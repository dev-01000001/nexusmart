SHELL := /usr/bin/env bash
export PATH := $(HOME)/.local/bin:/opt/homebrew/bin:$(HOME)/go/bin:$(HOME)/.cargo/bin:$(PATH)
export PROTOC := $(HOME)/.local/bin/protoc

GO_MODULES := pkg/common gen/go \
	$(wildcard services/gateway services/user services/product services/cart services/promotion services/order services/shipping services/notification services/search services/chat services/assistant tools/catalog-gen evals/assistant)

PY_TEST_DIRS := deploy/observability deploy/k8s deploy/k3s tools/chaos tools/backup tools/healthcheck tools/catalog-gen tools/import-vn-wards

.PHONY: proto lint test test-py test-db coverage up down demo demo-reset e2e seed e2e-web eval-assistant obs-up obs-down chaos helm-lint deploy rollback backup restore-drill

proto:
	buf lint
	buf generate
	cd gen/go && go mod tidy

lint:
	buf lint
	@set -euo pipefail; \
	for mod in $(GO_MODULES); do \
		if [ -f "$$mod/go.mod" ]; then \
			echo "==> gofmt & golangci-lint $$mod"; \
			unfmt=$$(gofmt -l "$$mod"); \
			if [ -n "$$unfmt" ]; then echo "Unformatted files: $$unfmt"; exit 1; fi; \
			(cd "$$mod" && golangci-lint run -c "$(CURDIR)/.golangci.yml" ./...) || exit 1; \
		fi; \
	done
	@set -euo pipefail; \
	if [ -f services/payment/Cargo.toml ]; then \
		echo "==> rustfmt & clippy services/payment"; \
		(cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings); \
	fi
	@set -euo pipefail; \
	if [ -f services/aiops/Cargo.toml ]; then \
		echo "==> rustfmt & clippy services/aiops"; \
		(cd services/aiops && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings); \
	fi

test:
	@set -euo pipefail; \
	for mod in $(GO_MODULES); do \
		if [ -f "$$mod/go.mod" ]; then \
			echo "==> go test $$mod"; \
			(cd "$$mod" && go test -race ./...) || exit 1; \
		fi; \
	done
	@set -euo pipefail; \
	if [ -f services/payment/Cargo.toml ]; then \
		echo "==> cargo test services/payment"; \
		(cd services/payment && cargo test); \
	fi
	@set -euo pipefail; \
	if [ -f services/aiops/Cargo.toml ]; then \
		echo "==> cargo test services/aiops"; \
		(cd services/aiops && cargo test); \
	fi
	$(MAKE) test-py

test-py:
	@set -euo pipefail; \
	found=0; \
	for root in $(PY_TEST_DIRS); do \
		[ -d "$$root" ] || continue; \
		while IFS= read -r f; do \
			[ -n "$$f" ] || continue; \
			found=1; \
			dir="$$(dirname "$$f")"; \
			base="$$(basename "$$f")"; \
			echo "==> python3 -I -m unittest $$f"; \
			python3 -I -m unittest discover -s "$$dir" -p "$$base" || exit 1; \
		done < <(find "$$root" -type f \( -name 'test_*.py' -o -name '*_test.py' \) | LC_ALL=C sort); \
	done; \
	if [ "$$found" -eq 0 ]; then echo "ERROR: no Python unittest files discovered" >&2; exit 1; fi

test-db:
	@bash scripts/test-db.sh

coverage:
	@bash scripts/coverage.sh

up:
	docker compose up -d --build

down:
	docker compose down -v

demo:
	@if [ ! -f .env ]; then cp .env.example .env && echo "Đã sao chép .env từ .env.example"; fi
	docker compose up -d --build --wait
	$(MAKE) seed
	@set -euo pipefail; \
	if [ -f .env ]; then set -a; . ./.env; set +a; fi; \
	printf 'Web: http://nexusmart.localhost:%s\n' "$${WEB_PORT:-3300}"; \
	printf 'Mailpit: http://127.0.0.1:%s\n' "$${MAILPIT_UI_PORT:-8025}"; \
	printf 'Tài khoản demo: docs/DEMO.md mục 2\n'

demo-reset:
	docker compose down -v
	docker compose up -d --build --wait
	$(MAKE) seed

# E2E runs inside the compose network (service gRPC ports are not published to the host).
e2e:
	GOMODCACHE="$$(go env GOMODCACHE)" docker compose --profile e2e run --rm --user "$$(id -u):$$(id -g)" e2e

# Idempotently seed storefront catalog (4 showcase shops, 5th catalog shop, categories, 18 products/159 SKUs,
# vouchers, flash sales, sites/domains, chat threads, demo buyer with verified phone & demo orders) via gateway REST.
seed:
	@set -euo pipefail; \
	_seed_gw="$${SEED_GATEWAY_URL:-}"; \
	_mp="$${MAILPIT_URL:-}"; \
	_admin_email="$${ADMIN_BOOTSTRAP_EMAIL:-}"; \
	_admin_pass="$${ADMIN_BOOTSTRAP_PASSWORD:-}"; \
	if [ -f .env ]; then set -a; source .env; set +a; fi; \
	export SEED_GATEWAY_URL="$${_seed_gw:-http://localhost:$${GATEWAY_PORT:-8080}}"; \
	export MAILPIT_URL="$${_mp:-http://localhost:$${MAILPIT_UI_PORT:-8025}}"; \
	export ADMIN_BOOTSTRAP_EMAIL="$${_admin_email:-$${ADMIN_BOOTSTRAP_EMAIL:-admin@nexusmart.local}}"; \
	export ADMIN_BOOTSTRAP_PASSWORD="$${_admin_pass:-$${ADMIN_BOOTSTRAP_PASSWORD:-AdminDevPassword123!}}"; \
	node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/seed/seed.mjs

# Web E2E suite through the BFF inside the compose network (never touches host web/.next or ports 3111/4777).
e2e-web:
	docker compose up -d --build --no-deps --wait web
	docker compose --profile e2e-web run --rm e2e-web

# Quantitative AI assistant evaluation (100 Vietnamese cases + 36 prompt-injection tests + SSE TTFT).
eval-assistant:
	cd evals/assistant && go run ./cmd/evalrunner --mode=$${LLM_MODE:-mock}

obs-up:
	docker compose --profile obs up -d --build --no-deps prometheus alertmanager telegram-relay loki promtail tempo cadvisor grafana aiops

obs-down:
	docker compose --profile obs stop aiops grafana cadvisor tempo promtail loki alertmanager telegram-relay prometheus
	docker compose --profile obs rm -f aiops grafana cadvisor tempo promtail loki alertmanager telegram-relay prometheus

chaos:
	./tools/chaos/run.sh

# Swarm F: Helm/K8s lint, one-command rollback, and database backup/restore drill
helm-lint:
	./deploy/k8s/scripts/lint.sh

deploy:
	ENV="$${ENV:-staging}" SERVICE="$${SERVICE:-all}" IMAGE_TAG="$(IMAGE_TAG)" DRY_RUN="$${DRY_RUN:-false}" ./deploy/k8s/scripts/deploy.sh

rollback:
	SERVICE="$(SERVICE)" REV="$(REV)" NAMESPACE="$${NAMESPACE:-nexusmart-staging}" ./deploy/k8s/scripts/rollback.sh

backup:
	./tools/backup/backup.sh

restore-drill:
	./tools/backup/restore-drill.sh --fresh
