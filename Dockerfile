# syntax=docker/dockerfile:1.7

# -----------------------------------------------------------------------------
# Stage 0: frontends
# -----------------------------------------------------------------------------
# The admin console (web/, served at /admin) and the user app (app/, served at /).
# Every build stage runs on the runner's own platform ($BUILDPLATFORM): the UIs'
# output is plain JS/CSS and Go cross-compiles, so a multi-arch build never runs
# npm, Vite or the Go compiler under QEMU. Only the scratch stage is per-arch.
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend

WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --prefer-offline
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM node:26-alpine AS appfrontend

WORKDIR /userapp
COPY app/package.json app/package-lock.json ./
RUN npm ci --prefer-offline
COPY app/ ./
RUN npm run build

# -----------------------------------------------------------------------------
# Stage 1: Go build
# -----------------------------------------------------------------------------
# Alpine-based Go image keeps the builder small. modernc/sqlite is pure Go so
# we do NOT need cgo; this lets us emit a fully-static binary that runs on
# `scratch`. It runs on $BUILDPLATFORM and cross-compiles for $TARGETARCH.
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine AS builder

WORKDIR /src

# Cache module downloads in their own layer.
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

# Only what the server build and the image need (the OpenAPI specs are
# embedded from internal/), so a change to web/, app/ or docs keeps this
# stage's cached layers.
COPY cmd ./cmd
COPY internal ./internal
COPY db ./db

# Build a small, static, stripped binary.
#   CGO_DISABLED => pure-Go; modernc/sqlite does not need C.
#   -trimpath    => reproducible, no local paths in binary.
#   -ldflags     => strip symbol + DWARF tables (-s -w).
ARG VERSION=dev
ARG REVISION=
ARG TARGETOS
ARG TARGETARCH
ENV CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH

RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go build \
        -trimpath \
        -ldflags="-s -w -X main.version=${VERSION} -X main.revision=${REVISION}" \
        -o /out/metareel \
        ./cmd/server

# -----------------------------------------------------------------------------
# Runtime stage
# -----------------------------------------------------------------------------
# `scratch` is the smallest possible base image (empty). Because the binary is
# fully static and we ship CA certs + tzdata from the builder, everything the
# app needs fits in ~15-20 MB total.
FROM scratch AS runtime

# Minimal filesystem scaffolding.
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/

# App binary + migration files + compiled frontend.
COPY --from=builder /out/metareel        /app/metareel
COPY --from=builder /src/db/migrations   /app/db/migrations
COPY --from=frontend /web/dist           /app/web/dist
COPY --from=appfrontend /userapp/dist    /app/app/dist

# A writable directory for the SQLite database file. When running under an
# unprivileged user, mount a named volume onto /app/data.
WORKDIR /app
VOLUME ["/app/data"]

# `scratch` has no /tmp, and SQLite needs a temp directory for index builds and
# large sorts (without one: "disk I/O error (6410)" during migrations). Point it
# at the writable data volume. TMPDIR likewise, for Go's temp files (import
# uploads are spooled to one while they're parsed).
ENV SQLITE_TMPDIR=/app/data
ENV TMPDIR=/app/data

# Drop privileges. User `65532:65532` is the distroless/nonroot convention –
# /etc/passwd isn't required for Go to run as a numeric UID.
USER 65532:65532

EXPOSE 8080

# Runtime defaults are provided by `internal/config` envDefault tags.
# Any environment variables provided at container runtime override those values.

ENTRYPOINT ["/app/metareel"]
