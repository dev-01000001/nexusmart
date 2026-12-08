package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/reflection"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/env"
	"github.com/nexusmart/core/pkg/common/jetstream"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/product/internal/events"
	"github.com/nexusmart/core/services/product/internal/server"
	"github.com/nexusmart/core/services/product/internal/store"
	"github.com/nexusmart/core/services/product/migrations"
)

func main() {
	serviceName := env.EnvString("SERVICE_NAME", "product")
	log := logger.New(serviceName, logger.WithLevel(parseLogLevel(env.EnvString("LOG_LEVEL", "info"))))
	if err := run(serviceName, log); err != nil {
		log.Error("product service exited with error", slog.String("error", err.Error()))
		os.Exit(1)
	}
}

func run(serviceName string, log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	grpcPort := env.EnvString("GRPC_PORT", "50052")
	httpPort := env.EnvString("HTTP_PORT", "8082")
	databaseURL := env.EnvString("DATABASE_URL", "")
	natsURL := env.EnvString("NATS_URL", "nats://nats:4222")
	natsStream := env.EnvString("NATS_STREAM", jetstream.DefaultPrimaryStream)
	outboxPollInterval := env.EnvDuration("OUTBOX_POLL_INTERVAL", jetstream.DefaultOutboxPollInterval)
	orderGRPCAddr := env.EnvString("ORDER_GRPC_ADDR", "")
	userGRPCAddr := env.EnvString("USER_GRPC_ADDR", "")
	userJWTPublicJWKS := env.EnvString("USER_JWT_PUBLIC_JWKS", "")
	serviceJWTPrivateKey := env.EnvString("SERVICE_JWT_PRIVATE_KEY", "")
	servicePublicJWKS := env.EnvString("SERVICE_PUBLIC_JWKS", "")
	allowDevKeys := auth.ParseAllowDevKeys(env.EnvString("ALLOW_DEV_KEYS", ""))
	otelEndpoint := env.EnvString("OTEL_EXPORTER_OTLP_ENDPOINT", "")
	otelInsecure := env.EnvBool("OTEL_EXPORTER_OTLP_INSECURE", true)
	importMaxBytes := env.EnvInt("PRODUCT_IMPORT_MAX_BYTES", server.DefaultProductImportMaxBytes)
	importMaxRows := env.EnvInt("PRODUCT_IMPORT_MAX_ROWS", server.DefaultProductImportMaxRows)

	if databaseURL == "" {
		return errors.New("DATABASE_URL is required")
	}

	shutdownTelemetry, err := telemetry.Init(ctx, telemetry.Config{
		ServiceName:  serviceName,
		OTLPEndpoint: otelEndpoint,
		Insecure:     otelInsecure,
	})
	if err != nil {
		return fmt.Errorf("init telemetry: %w", err)
	}
	defer func() {
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownTelemetry(shutCtx)
	}()

	jwtMgr, err := auth.NewUserVerifier(userJWTPublicJWKS, allowDevKeys)
	if err != nil {
		return fmt.Errorf("init user JWT verifier: %w", err)
	}

	var svcMgr *auth.Manager
	if serviceJWTPrivateKey != "" {
		svcMgr, err = auth.NewServiceManager("product-service", serviceJWTPrivateKey, servicePublicJWKS, auth.ServiceTokenTTL, allowDevKeys)
		if err != nil {
			return fmt.Errorf("init service JWT manager: %w", err)
		}
	} else {
		svcMgr, err = auth.NewServiceVerifier(servicePublicJWKS, allowDevKeys)
		if err != nil {
			return fmt.Errorf("init service JWT verifier: %w", err)
		}
		log.Warn("SERVICE_JWT_PRIVATE_KEY not set; product-service cannot sign internal service tokens for RecordShopViolation")
	}
	if err := auth.CheckDisjointKids(jwtMgr, svcMgr); err != nil {
		return fmt.Errorf("validate JWT key separation: %w", err)
	}

	pool, err := connectPostgresWithRetry(ctx, databaseURL, log)
	if err != nil {
		return fmt.Errorf("connect postgres: %w", err)
	}
	defer pool.Close()

	if err := migrations.Apply(ctx, pool); err != nil {
		return fmt.Errorf("apply migrations: %w", err)
	}
	log.Info("database migrations applied successfully")

	nc, js, err := connectNATSWithRetry(ctx, natsURL, natsStream, log)
	if err != nil {
		return fmt.Errorf("connect nats: %w", err)
	}
	defer nc.Close()
	log.Info("connected to NATS JetStream", slog.String("stream", natsStream))

	pgStore := store.NewPgStore(pool)
	pgStore.SetLogger(log)
	red := metrics.NewRED(serviceName, nil)

	grpcServer := grpc.NewServer(
		grpc.ChainUnaryInterceptor(
			telemetry.GRPCUnaryServerInterceptor(serviceName),
			red.GRPCUnaryServerInterceptor(),
			logger.GRPCUnaryServerInterceptor(log),
			auth.GRPCUnaryServerInterceptor(jwtMgr, svcMgr),
		),
	)
	productSrv := server.New(pgStore, log)
	productSrv.SetServiceAuth(svcMgr)
	productSrv.SetImportLimits(importMaxBytes, importMaxRows)
	if orderGRPCAddr != "" {
		orderConn, dialErr := grpc.NewClient(
			orderGRPCAddr,
			grpc.WithTransportCredentials(insecure.NewCredentials()),
			grpc.WithChainUnaryInterceptor(telemetry.GRPCUnaryClientInterceptor(serviceName)),
		)
		if dialErr != nil {
			log.Warn("failed to initialize lazy order grpc client", slog.String("addr", orderGRPCAddr), slog.String("error", dialErr.Error()))
		} else {
			defer func() { _ = orderConn.Close() }()
			productSrv.SetOrderClient(orderv1.NewOrderServiceClient(orderConn))
		}
	}
	if userGRPCAddr != "" {
		userConn, dialErr := grpc.NewClient(
			userGRPCAddr,
			grpc.WithTransportCredentials(insecure.NewCredentials()),
			grpc.WithChainUnaryInterceptor(telemetry.GRPCUnaryClientInterceptor(serviceName)),
		)
		if dialErr != nil {
			log.Warn("failed to initialize lazy user grpc client", slog.String("addr", userGRPCAddr), slog.String("error", dialErr.Error()))
		} else {
			defer func() { _ = userConn.Close() }()
			productSrv.SetUserClient(userv1.NewUserServiceClient(userConn))
		}
	}
	productv1.RegisterProductServiceServer(grpcServer, productSrv)
	reflection.Register(grpcServer)

	outboxRelay := events.NewOutboxRelay(pgStore, js, log, outboxPollInterval, productSrv.OutboxTrigger())
	shopStatusConsumer := events.NewConsumer(js, js, pgStore, events.NewShopStatusHandler(pgStore, log), log, natsStream)
	if err := shopStatusConsumer.Start(ctx); err != nil {
		return fmt.Errorf("start shop status consumer: %w", err)
	}
	var bgWG sync.WaitGroup
	defer func() {
		stop()
		_ = shopStatusConsumer.Stop()
		bgWG.Wait()
	}()
	bgWG.Add(2)
	go func() {
		defer bgWG.Done()
		outboxRelay.Run(ctx)
	}()
	go func() {
		defer bgWG.Done()
		productSrv.RunImportWorker(ctx, 250*time.Millisecond)
	}()

	grpcLis, err := net.Listen("tcp", ":"+grpcPort)
	if err != nil {
		return fmt.Errorf("listen grpc :%s: %w", grpcPort, err)
	}

	opsHandler := metrics.NewOpsHandler(serviceName, func(rctx context.Context) error {
		pingCtx, cancel := context.WithTimeout(rctx, 2*time.Second)
		defer cancel()
		if err := pgStore.Ping(pingCtx); err != nil {
			return fmt.Errorf("postgres not ready: %w", err)
		}
		if !nc.IsConnected() {
			return errors.New("nats not connected")
		}
		return nil
	}, nil)
	httpHandler := telemetry.HTTPMiddleware(serviceName)(red.HTTPMiddleware()(opsHandler))

	httpServer := &http.Server{
		Addr:              ":" + httpPort,
		Handler:           httpHandler,
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 2)
	go func() {
		log.Info("starting product gRPC server", slog.String("addr", ":"+grpcPort))
		if err := grpcServer.Serve(grpcLis); err != nil {
			errCh <- fmt.Errorf("grpc serve: %w", err)
		}
	}()
	go func() {
		log.Info("starting product HTTP ops server", slog.String("addr", ":"+httpPort))
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- fmt.Errorf("http serve: %w", err)
		}
	}()

	select {
	case <-ctx.Done():
		log.Info("shutting down product service")
	case serveErr := <-errCh:
		stop()
		_ = shopStatusConsumer.Stop()
		bgWG.Wait()
		return serveErr
	}

	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutCtx)
	grpcServer.GracefulStop()
	_ = shopStatusConsumer.Stop()
	bgWG.Wait()
	return nil
}

func connectNATSWithRetry(ctx context.Context, natsURL, streamName string, log *slog.Logger) (*nats.Conn, nats.JetStreamContext, error) {
	var lastErr error
	for attempt := 1; attempt <= 15; attempt++ {
		nc, err := nats.Connect(
			natsURL,
			nats.Name("nexusmart-product"),
			nats.MaxReconnects(-1),
			nats.ReconnectWait(time.Second),
		)
		if err == nil {
			js, jsErr := nc.JetStream()
			if jsErr == nil {
				ensureErr := events.EnsureStreams(js, streamName)
				if ensureErr == nil {
					return nc, js, nil
				}
				lastErr = ensureErr
			} else {
				lastErr = jsErr
			}
			nc.Close()
		} else {
			lastErr = err
		}

		log.Warn("waiting for nats jetstream", slog.Int("attempt", attempt), slog.String("error", lastErr.Error()))
		timer := time.NewTimer(time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, nil, ctx.Err()
		case <-timer.C:
		}
	}
	return nil, nil, fmt.Errorf("nats unavailable after retries: %w", lastErr)
}

func connectPostgresWithRetry(ctx context.Context, databaseURL string, log *slog.Logger) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.MaxConns = 25
	cfg.MinConns = 2
	cfg.MaxConnLifetime = 30 * time.Minute

	var lastErr error
	for attempt := 1; attempt <= 15; attempt++ {
		pool, err := pgxpool.NewWithConfig(ctx, cfg)
		if err == nil {
			pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			pingErr := pool.Ping(pingCtx)
			cancel()
			if pingErr == nil {
				return pool, nil
			}
			pool.Close()
			lastErr = pingErr
		} else {
			lastErr = err
		}
		log.Warn("waiting for postgres", slog.Int("attempt", attempt), slog.String("error", lastErr.Error()))
		timer := time.NewTimer(time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
	return nil, fmt.Errorf("postgres unavailable after retries: %w", lastErr)
}

func parseLogLevel(raw string) slog.Level {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}
