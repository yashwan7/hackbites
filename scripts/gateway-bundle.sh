#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if [ "$#" -gt 1 ]; then
  echo "Usage: $0 [output.tar.gz]" >&2
  exit 2
fi
output=${1:-.triarch/uno-q/triarch-gateway.tar.gz}
mkdir -p "$(dirname "$output")"

if [ ! -x dashboard/node_modules/.bin/vite ] || [ dashboard/package-lock.json -nt dashboard/node_modules/.package-lock.json ]; then
  (cd dashboard && npm ci --no-audit --no-fund)
fi
(cd dashboard && npm run build)

# Use the Git index to select runtime source. Keep device keys and databases local.
package_files=$(mktemp)
trap 'rm -f "$package_files"' EXIT
git ls-files -z -- backend core ml security sensors scripts/start.sh LICENSE > "$package_files"
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$output" --null -T "$package_files" dashboard/dist
printf '%s\n' "$output"
