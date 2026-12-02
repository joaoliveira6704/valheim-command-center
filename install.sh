#!/usr/bin/env bash
# Convenience wrapper: sudo bash install.sh
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$ROOT/deploy/install.sh" "$@"
