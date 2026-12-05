#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

prebuilt=0
if [ "${1:-}" = "--prebuilt" ]; then
  prebuilt=1
  shift
fi
if [ "$#" -ne 0 ]; then
  echo "Usage: $0 [--prebuilt]" >&2
  exit 2
fi
if [ "$prebuilt" -eq 1 ] && [ ! -f dashboard/dist/index.html ]; then
  echo "Prebuilt dashboard is missing. Extract a TRIARCH gateway bundle first." >&2
  exit 1
fi

check_python() {
  "$1" -c 'import sys; sys.exit(sys.version_info < (3, 11))' || {
    echo "TRIARCH needs Python 3.11+. Set TRIARCH_PYTHON to the interpreter path on first launch." >&2
    exit 1
  }
}

if [ ! -x .venv/bin/python ]; then
  interpreter=${TRIARCH_PYTHON:-python3}
  if [ -z "${TRIARCH_PYTHON:-}" ] && command -v python3.11 >/dev/null 2>&1; then
    interpreter=python3.11
  fi
  check_python "$interpreter"
  "$interpreter" -m venv .venv
else
  check_python .venv/bin/python
fi
if [ ! -f .venv/.triarch-installed ] || [ backend/requirements.txt -nt .venv/.triarch-installed ]; then
  if [ -n "${TRIARCH_WHEELHOUSE:-}" ]; then
    .venv/bin/python -m pip install --no-index --find-links "$TRIARCH_WHEELHOUSE" -r backend/requirements.txt
  else
    .venv/bin/python -m pip install -r backend/requirements.txt
  fi
  touch .venv/.triarch-installed
fi

if [ "$prebuilt" -eq 0 ]; then
  if [ ! -x dashboard/node_modules/.bin/vite ] || [ dashboard/package-lock.json -nt dashboard/node_modules/.package-lock.json ]; then
    (cd dashboard && npm ci --no-audit --no-fund)
  fi
  (cd dashboard && npm run build)
fi
exec .venv/bin/python -m uvicorn backend.merge_engine.service:app --host 127.0.0.1 --port "${PORT:-8000}"
