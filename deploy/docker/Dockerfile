# syntax=docker/dockerfile:1
# Mad Marbles container image: a single static binary on distroless/static.
#
# Build (from the repository root):
#   docker build -f deploy/docker/Dockerfile -t mad-marbles .
# Run (read-only root, no capabilities, scores on a volume):
#   docker run --rm -p 8080:8080 --read-only --cap-drop ALL \
#     --security-opt no-new-privileges -v mad-marbles-data:/data mad-marbles
# See compose.yaml next to this file for a complete example.

ARG GO_VERSION=1.24

FROM golang:${GO_VERSION}-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# CGO_ENABLED=0 is required: a static binary for distroless/static, and the
# in-process sandbox (Landlock, capability drop) needs syscall.AllThreadsSyscall,
# which is unavailable in cgo builds.
RUN CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags "-s -w" -o /mad-marbles ./cmd/mad-marbles \
 && /mad-marbles -version
# the data directory, owned by the distroless "nonroot" user (65532)
RUN mkdir -p /out/data && chown 65532:65532 /out/data && chmod 0700 /out/data

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /mad-marbles /usr/local/bin/mad-marbles
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
VOLUME ["/data"]
EXPOSE 8080
# Unprivileged port inside the container; publish it as 80/443 on the host.
# For TLS mount the certificate read-only, e.g. -v /etc/mad-marbles/tls:/tls:ro
# and add: -tls-cert /tls/fullchain.pem -tls-key /tls/privkey.pem
ENTRYPOINT ["/usr/local/bin/mad-marbles", "-listen", "0.0.0.0", "-port", "8080", "-data-dir", "/data"]
# distroless has no shell or curl, so there is no HEALTHCHECK here; probe
# GET /healthz from your orchestrator (Kubernetes httpGet, Traefik, ...).
