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
	chatv1 "github.com/nexusmart/core/gen/go/nexusmart/chat/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/jetstream"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/pkg/common/metrics"
	"github.com/nexusmart/core/pkg/common/telemetry"
	"github.com/nexusmart/core/services/chat/internal/assistantclient"
	"github.com/nexusmart/core/services/chat/internal/config"
	"github.com/nexusmart/core/services/chat/internal/db"
	"github.com/nexusmart/core/services/chat/internal/events"
	"github.com/nexusmart/core/services/chat/internal/grpcserver"
	"github.com/nexusmart/core/services/chat/internal/hub"
	chatmetrics "github.com/nexusmart/core/services/chat/internal/metrics"
	"github.com/nexusmart/core/services/chat/internal/orderclient"
	"github.com/nexusmart/core/services/chat/internal/productclient"
	"github.com/nexusmart/core/services/chat/internal/promotionclient"
	"github.com/nexusmart/core/services/chat/internal/service"
	"github.com/nexusmart/core/services/chat/internal/store"
	"github.com/nexusmart/core/services/chat/internal/ticket"
	"github.com/nexusmart/core/services/chat/internal/userclient"
	"github.com/nexusmart/core/services/chat/internal/validator"
	"github.com/nexusmart/core/services/chat/internal/ws"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/redis/go-redis/v9"
	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/reflection"
)

func main() {
	if err := run(); err != nil {
		os.Exit(1)
	}
}

func run() error {
	cfg := config.Load()
	log := logger.New(cfg.ServiceName, logger.WithLevel(cfg.LogLevel)).With(slog.String("instance_id", cfg.InstanceID))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	shutdownTelemetry, err := telemetry.Init(ctx, telemetry.Config{
		ServiceName:  cfg.ServiceName,
		OTLPEndpoint: cfg.OTLPEndpoint,
		Insecure:     cfg.OTLPInsecure,
		SampleRatio:  1.0,
	})
	if err != nil {
		log.Error("failed to init telemetry", slog.String("error", err.Error()))
		return err
	}
	defer func() {
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownTelemetry(shutCtx)
	}()

	if err := cfg.Validate(); err != nil {
		log.Error("invalid chat configuration", slog.String("error", err.Error()))
		return err
	}

	jwtMgr, err := auth.NewUserVerifier(cfg.UserJWTPublicJWKS, cfg.AllowDevKeys)
	if err != nil {
		log.Error("failed to init user JWT verifier", slog.String("error", err.Error()))
		return err
	}

	cm := chatmetrics.New(prometheus.DefaultRegisterer)

	svcMgr, bannedChecker, closeProductClient, err := initServiceAuthAndBannedKeywordChecker(cfg, cm, log)
	if err != nil {
		log.Error("failed to init service JWT manager / product moderation client", slog.String("error", err.Error()))
		return err
	}
	if closeProductClient != nil {
		defer func() { _ = closeProductClient() }()
	}
	if err := auth.CheckDisjointKids(jwtMgr, svcMgr); err != nil {
		log.Error("JWT key separation validation failed", slog.String("error", err.Error()))
		return err
	}
	if err := ticket.ValidateSecret(cfg.ChatWSTicketSecret, cfg.AllowDevKeys); err != nil {
		log.Error("invalid CHAT_WS_TICKET_SECRET", slog.String("error", err.Error()))
		return err
	}

	pool, err := connectPostgres(ctx, cfg.DatabaseURL, log)
	if err != nil {
		log.Error("failed to connect postgres", slog.String("error", err.Error()))
		return err
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		log.Error("failed to migrate chat_db", slog.String("error", err.Error()))
		return err
	}
	log.Info("chat_db migrated cleanly")

	rdb, err := connectRedis(ctx, cfg.RedisAddr, cfg.RedisPassword, log)
	if err != nil {
		log.Error("failed to connect redis", slog.String("error", err.Error()))
		return err
	}
	defer func() { _ = rdb.Close() }()

	ticketMgr, err := ticket.NewManager(rdb, cfg.ChatWSTicketSecret, cfg.WSTicketTTL)
	if err != nil {
		log.Error("failed to init ws ticket manager", slog.String("error", err.Error()))
		return err
	}

	red := metrics.NewRED(cfg.ServiceName, prometheus.DefaultRegisterer)

	chatHub := hub.New(rdb, cfg.InstanceID, cm, log)
	hubCtx, hubCancel := context.WithCancel(ctx)
	var (
		hubWG       sync.WaitGroup
		stopHubOnce sync.Once
	)
	hubWG.Add(1)
	go func() {
		defer hubWG.Done()
		chatHub.Run(hubCtx)
	}()
	stopHub := func() {
		hubCancel()
		done := make(chan struct{})
		go func() {
			hubWG.Wait()
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			log.Warn("timed out waiting for chat hub presence cleanup")
		}
	}
	// Deferred after rdb.Close() so hub presence cleanup always finishes before Redis closes (H-05).
	defer stopHubOnce.Do(stopHub)
	subWaitCtx, subWaitCancel := context.WithTimeout(ctx, 5*time.Second)
	if subErr := chatHub.WaitSubscribed(subWaitCtx); subErr != nil {
		log.Warn("redis pubsub initial subscribe still pending", slog.String("error", subErr.Error()))
	}
	subWaitCancel()

	var svcOpts []service.Option
	svcOpts = append(svcOpts,
		service.WithSiteRootDomain(cfg.SiteRootDomain),
		service.WithMetrics(cm),
		service.WithOutboxEnabled(cfg.NATSURL != ""),
		service.WithResponseStatsCacheTTL(cfg.ResponseStatsCacheTTL),
	)
	if bannedChecker != nil {
		svcOpts = append(svcOpts, service.WithBannedKeywordChecker(bannedChecker))
	}
	if cfg.UserGRPCAddr != "" {
		uc, ucErr := userclient.New(cfg.UserGRPCAddr, cfg.ServiceName)
		if ucErr != nil {
			log.Warn("user gRPC client unavailable; shop status verification disabled", slog.String("error", ucErr.Error()))
		} else {
			svcOpts = append(svcOpts, service.WithShopChecker(uc))
			defer func() { _ = uc.Close() }()
		}
	}
	if cfg.PromotionGRPCAddr != "" {
		prc, prcErr := promotionclient.New(cfg.PromotionGRPCAddr, cfg.ServiceName)
		if prcErr != nil {
			log.Warn("promotion gRPC client unavailable; voucher chat cards disabled", slog.String("error", prcErr.Error()))
		} else {
			svcOpts = append(svcOpts, service.WithVoucherVerifier(prc))
			defer func() { _ = prc.Close() }()
		}
	} else {
		log.Warn("PROMOTION_GRPC_ADDR not configured; voucher chat cards disabled")
	}
	if cfg.OrderGRPCAddr != "" {
		oc, ocErr := orderclient.New(cfg.OrderGRPCAddr, cfg.ServiceName)
		if ocErr != nil {
			log.Warn("order gRPC client unavailable; admin return case chat lookup disabled", slog.String("error", ocErr.Error()))
		} else {
			svcOpts = append(svcOpts, service.WithReturnCaseReader(oc))
			defer func() { _ = oc.Close() }()
		}
	} else {
		log.Warn("ORDER_GRPC_ADDR not configured; admin return case chat lookup disabled")
	}
	if cfg.AssistantGRPCAddr != "" {
		ac, acErr := assistantclient.New(cfg.AssistantGRPCAddr, cfg.ServiceName)
		if acErr != nil {
			log.Warn("assistant gRPC client unavailable; CSKH support ticket messaging disabled", slog.String("error", acErr.Error()))
		} else {
			svcOpts = append(svcOpts, service.WithSupportTicketReader(ac))
			defer func() { _ = ac.Close() }()
		}
	} else {
		log.Warn("ASSISTANT_GRPC_ADDR not configured; CSKH support ticket messaging disabled")
	}

	imgValidator := validator.NewImageValidator(validator.ImageValidatorConfig{
		Mode:         cfg.ImageValidateMode,
		MaxBytes:     cfg.ImageMaxBytes,
		AllowedHosts: cfg.ImageAllowedHosts,
	})
	pgStore := store.NewPGStore(pool)

	var (
		nc          *nats.Conn
		relayCancel context.CancelFunc
		relayWG     sync.WaitGroup
	)
	if cfg.NATSURL != "" {
		var js nats.JetStreamContext
		nc, js, err = connectNATS(ctx, cfg.NATSURL, cfg.NATSStream, log)
		if err != nil {
			log.Error("failed to connect nats", slog.String("error", err.Error()))
			return err
		}
		outboxWakeCh := make(chan struct{}, 1)
		svcOpts = append(svcOpts, service.WithOutboxNotify(func() {
			select {
			case outboxWakeCh <- struct{}{}:
			default:
			}
		}))
		relayCtx, cancelRelay := context.WithCancel(context.Background())
		relayCancel = cancelRelay
		relay := events.NewOutboxRelay(pgStore, js, log, cfg.OutboxPollInterval, outboxWakeCh)
		relayWG.Add(1)
		go func() {
			defer relayWG.Done()
			relay.Run(relayCtx)
		}()
		log.Info("chat outbox relay started", slog.String("stream", cfg.NATSStream))
	}

	chatSvc := service.NewChatService(pgStore, chatHub, ticketMgr, imgValidator, log, svcOpts...)

	// gRPC server (:50060).
	grpcSrv := grpc.NewServer(
		grpc.ChainUnaryInterceptor(
			telemetry.GRPCUnaryServerInterceptor(cfg.ServiceName),
			red.GRPCUnaryServerInterceptor(),
			logger.GRPCUnaryServerInterceptor(log),
			auth.GRPCUnaryServerInterceptor(jwtMgr, svcMgr),
		),
	)
	chatv1.RegisterChatServiceServer(grpcSrv, grpcserver.New(chatSvc))

	healthSrv := health.NewServer()
	healthSrv.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	healthSrv.SetServingStatus("nexusmart.chat.v1.ChatService", healthpb.HealthCheckResponse_SERVING)
	healthpb.RegisterHealthServer(grpcSrv, healthSrv)
	reflection.Register(grpcSrv)

	grpcLis, err := net.Listen("tcp", ":"+cfg.GRPCPort)
	if err != nil {
		log.Error("failed to listen gRPC", slog.String("port", cfg.GRPCPort), slog.String("error", err.Error()))
		return err
	}

	// HTTP + WebSocket server (:8090): /ws, /healthz, /readyz, /metrics.
	readyFn := func(rctx context.Context) error {
		checkCtx, cancel := context.WithTimeout(rctx, 2*time.Second)
		defer cancel()
		if err := pool.Ping(checkCtx); err != nil {
			return fmt.Errorf("postgres: %w", err)
		}
		if err := rdb.Ping(checkCtx).Err(); err != nil {
			return fmt.Errorf("redis: %w", err)
		}
		if nc != nil && !nc.IsConnected() {
			return errors.New("nats: not connected")
		}
		return nil
	}
	opsHandler := telemetry.HTTPMiddleware(cfg.ServiceName)(
		red.HTTPMiddleware()(
			metrics.NewOpsHandler(cfg.ServiceName, readyFn, prometheus.DefaultGatherer),
		),
	)
	wsHandler := ws.NewHandler(chatSvc, chatHub, jwtMgr, ticketMgr, ws.Config{
		SiteRootDomain:  cfg.SiteRootDomain,
		AllowedOrigins:  cfg.WSAllowedOrigins,
		ShutdownCtx:     ctx,
		WSTokenVerifier: ticketMgr,
	}, log)

	mux := http.NewServeMux()
	mux.Handle("/ws", wsHandler)
	mux.Handle("/healthz", opsHandler)
	mux.Handle("/readyz", opsHandler)
	mux.Handle("/metrics", opsHandler)

	// Intentionally omit ReadTimeout/WriteTimeout so long-lived WebSocket connections never drop.
	httpSrv := &http.Server{
		Addr:              ":" + cfg.HTTPPort,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 2)
	go func() {
		log.Info("chat gRPC server listening", slog.String("port", cfg.GRPCPort))
		if serveErr := grpcSrv.Serve(grpcLis); serveErr != nil {
			errCh <- fmt.Errorf("grpc serve: %w", serveErr)
		}
	}()
	go func() {
		log.Info("chat HTTP/WS server listening", slog.String("port", cfg.HTTPPort))
		if serveErr := httpSrv.ListenAndServe(); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- fmt.Errorf("http serve: %w", serveErr)
		}
	}()

	select {
	case <-ctx.Done():
		log.Info("shutting down chat service")
	case serveErr := <-errCh:
		log.Error("chat server error", slog.String("error", serveErr.Error()))
		stop()
	}

	healthSrv.SetServingStatus("", healthpb.HealthCheckResponse_NOT_SERVING)
	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutCtx)
	grpcSrv.GracefulStop()
	stopHubOnce.Do(stopHub)
	if relayCancel != nil {
		relayCancel()
		relayWG.Wait()
	}
	if nc != nil {
		nc.Close()
	}
	log.Info("chat service stopped cleanly")
	return nil
}

func initServiceAuthAndBannedKeywordChecker(
	cfg config.Config,
	cm *chatmetrics.Metrics,
	log *slog.Logger,
) (*auth.Manager, service.BannedKeywordChecker, func() error, error) {
	if err := cfg.Validate(); err != nil {
		return nil, nil, nil, err
	}
	hasKey := strings.TrimSpace(cfg.ServiceJWTPrivateKey) != ""
	hasProductAddr := strings.TrimSpace(cfg.ProductGRPCAddr) != ""

	var (
		svcMgr *auth.Manager
		err    error
	)
	if hasKey {
		svcMgr, err = auth.NewServiceManager(
			productclient.InternalServiceName,
			cfg.ServiceJWTPrivateKey,
			cfg.ServicePublicJWKS,
			auth.ServiceTokenTTL,
			cfg.AllowDevKeys,
		)
		if err != nil {
			return nil, nil, nil, fmt.Errorf("init service JWT manager: %w", err)
		}
	} else {
		svcMgr, err = auth.NewServiceVerifier(cfg.ServicePublicJWKS, cfg.AllowDevKeys)
		if err != nil {
			return nil, nil, nil, fmt.Errorf("init service JWT verifier: %w", err)
		}
	}

	if !hasKey || !hasProductAddr {
		if log != nil {
			log.Warn("banned keyword moderation disabled: missing SERVICE_JWT_PRIVATE_KEY or PRODUCT_GRPC_ADDR",
				slog.Bool("has_service_key", hasKey),
				slog.Bool("has_product_addr", hasProductAddr),
				slog.String("app_env", cfg.AppEnv),
			)
		}
		return svcMgr, nil, nil, nil
	}

	pc, err := productclient.New(
		cfg.ProductGRPCAddr,
		cfg.ServiceName,
		svcMgr,
		cfg.BannedKeywordsCacheTTL,
		productclient.WithLogger(log),
		productclient.WithMetrics(cm),
	)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("init product banned keyword client: %w", err)
	}
	return svcMgr, pc, pc.Close, nil
}

func connectNATS(ctx context.Context, natsURL, streamName string, log *slog.Logger) (*nats.Conn, nats.JetStreamContext, error) {
	var lastErr error
	for attempt := 1; attempt <= 20; attempt++ {
		nc, err := nats.Connect(natsURL,
			nats.Name("nexusmart-chat"),
			nats.MaxReconnects(-1),
			nats.ReconnectWait(time.Second),
		)
		if err == nil {
			js, jsErr := nc.JetStream()
			if jsErr == nil {
				if ensErr := jetstream.EnsurePrimaryStream(js, streamName); ensErr == nil {
					return nc, js, nil
				} else {
					err = ensErr
				}
			} else {
				err = jsErr
			}
			nc.Close()
		}
		lastErr = err
		log.Warn("waiting for nats...", slog.Int("attempt", attempt), slog.String("error", err.Error()))
		select {
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-time.After(time.Second):
		}
	}
	return nil, nil, fmt.Errorf("nats unavailable after retries: %w", lastErr)
}

func connectPostgres(ctx context.Context, dsn string, log *slog.Logger) (*pgxpool.Pool, error) {
	var lastErr error
	for attempt := 1; attempt <= 20; attempt++ {
		ensureCtx, ensureCancel := context.WithTimeout(ctx, 5*time.Second)
		err := db.EnsureDatabase(ensureCtx, dsn)
		ensureCancel()
		if err == nil {
			poolCfg, parseErr := pgxpool.ParseConfig(dsn)
			if parseErr != nil {
				return nil, fmt.Errorf("parse database url: %w", parseErr)
			}
			poolCfg.MaxConns = 30
			poolCfg.MinConns = 4

			pool, newErr := pgxpool.NewWithConfig(ctx, poolCfg)
			if newErr == nil {
				pingCtx, pingCancel := context.WithTimeout(ctx, 3*time.Second)
				pingErr := pool.Ping(pingCtx)
				pingCancel()
				if pingErr == nil {
					return pool, nil
				}
				pool.Close()
				err = pingErr
			} else {
				err = newErr
			}
		}
		lastErr = err
		log.Warn("waiting for postgres...", slog.Int("attempt", attempt), slog.String("error", err.Error()))
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Second):
		}
	}
	return nil, fmt.Errorf("postgres unavailable after retries: %w", lastErr)
}

func connectRedis(ctx context.Context, addr, password string, log *slog.Logger) (*redis.Client, error) {
	rdb := redis.NewClient(&redis.Options{
		Addr:         addr,
		Password:     password,
		PoolSize:     100,
		MinIdleConns: 10,
		DialTimeout:  3 * time.Second,
		ReadTimeout:  3 * time.Second,
		WriteTimeout: 3 * time.Second,
	})

	var lastErr error
	for attempt := 1; attempt <= 20; attempt++ {
		pingCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		err := rdb.Ping(pingCtx).Err()
		cancel()
		if err == nil {
			return rdb, nil
		}
		lastErr = err
		log.Warn("waiting for redis...", slog.Int("attempt", attempt), slog.String("error", err.Error()))
		select {
		case <-ctx.Done():
			_ = rdb.Close()
			return nil, ctx.Err()
		case <-time.After(time.Second):
		}
	}
	_ = rdb.Close()
	return nil, fmt.Errorf("redis unavailable after retries: %w", lastErr)
}
