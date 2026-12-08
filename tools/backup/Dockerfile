# Multi-stage non-root backup image for NexusMart PostgreSQL K8s CronJob (F-20).
# Build context: repository root
#   docker build -f tools/backup/Dockerfile -t ghcr.io/nexusmart/pg-backup:16-alpine .
FROM postgres:16-alpine AS tools-builder

RUN apk add --no-cache bash openssl python3 aws-cli \
    && for bin in psql pg_dump pg_dumpall bash openssl python3 aws sha256sum tar; do \
         command -v "${bin}" >/dev/null; \
       done

FROM tools-builder AS runtime

USER 70:70
WORKDIR /tmp
ENTRYPOINT ["/bin/bash"]
