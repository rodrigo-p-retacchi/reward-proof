#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)"

if ! command -v aiken >/dev/null 2>&1; then
  AIKEN_VERSION="v1.1.24"
  case "$(uname -m)" in
    arm64|aarch64) TARGET="aarch64-unknown-linux-musl" ;;
    *) TARGET="x86_64-unknown-linux-musl" ;;
  esac
  AIKEN_DIR="/tmp/aiken-$AIKEN_VERSION"
  mkdir -p "$AIKEN_DIR"
  curl -fsSL "https://github.com/aiken-lang/aiken/releases/download/$AIKEN_VERSION/aiken-$TARGET.tar.gz" \
    | tar -xz -C "$AIKEN_DIR"
  AIKEN_BIN="$(find "$AIKEN_DIR" -type f -name aiken | head -n 1)"
  chmod +x "$AIKEN_BIN"
  export PATH="$(dirname "$AIKEN_BIN"):$PATH"
fi

cd "$REPO_ROOT/on-chain"
aiken build
mkdir -p "$REPO_ROOT/blueprint"
cp "$REPO_ROOT/on-chain/plutus.json" "$REPO_ROOT/blueprint/plutus.json"

cd "$REPO_ROOT/off-chain"
npm ci --no-fund --no-audit
npm run build

cd "$REPO_ROOT/frontend"
npm ci --no-fund --no-audit
npm run build
