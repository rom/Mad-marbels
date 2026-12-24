# Mad Marbles — build, test and run.
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
BIN     ?= bin/mad-marbles
GOFLAGS ?= -trimpath
LDFLAGS ?= -s -w -X main.version=$(VERSION)
PORT    ?= 8080

# CGO_ENABLED=0 matters: with cgo, Go's runtime cannot keep the Landlock and
# capability changes consistent across threads, so the sandbox skips them.
export CGO_ENABLED = 0

.PHONY: all build test i18n-check vet check run dev autopilot certs clean

all: check build

build:
	go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o $(BIN) ./cmd/mad-marbles

test: i18n-check
	go test ./...

# Every text has a Swedish translation; needs Node.js.
i18n-check:
	node --test tools/i18n.test.mjs

vet:
	go vet ./...

check: vet test

run: build
	$(BIN) -port $(PORT) -data-dir data

# Run without rate limits (for local play tests and the autopilot).
dev: build
	$(BIN) -listen 127.0.0.1 -port $(PORT) -data-dir data -rate-limit 100000 -rate-burst 10000 -unlock-all

# Headless play test of every level; needs Node.js and a running "make dev".
autopilot:
	node tools/autopilot.mjs http://127.0.0.1:$(PORT) $(or $(DIFFICULTY),normal)

certs:
	scripts/gen-selfsigned.sh certs

clean:
	rm -rf bin
