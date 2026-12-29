#!/usr/bin/env bash
# Build Theoria as a Sol app: apps/sol/build.sh VERSION [os/arch ...]
# Leaves apps/sol/build/theoria-OS-ARCH/, a folder that `sol app install` takes.
# With --page-built the page in dist/ is taken as it is; only the Go program is built.
# PUBLISHER=<channel id> names who may sign updates. release.sh sets it; a folder without it is updated by hand.
set -euo pipefail
cd "$(dirname "$0")"
page=1
if [[ ${1:-} == --page-built ]]; then page=; shift; fi
version=${1:?usage: apps/sol/build.sh [--page-built] VERSION [os/arch ...]}
[[ $version =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || { echo "VERSION must look like 1.2.3" >&2; exit 1; }
shift
targets=("$@")
[[ ${#targets[@]} -gt 0 ]] || targets=("$(go env GOOS)/$(go env GOARCH)")
updates=
if [[ -n ${PUBLISHER:-} ]]; then
  [[ $PUBLISHER =~ ^[a-z2-7]{52}$ ]] || { echo "PUBLISHER must be a Sol channel id" >&2; exit 1; }
  updates="  \"updates\": {\"method\": \"github-channel\", \"format\": \"sol-app\", \"repository\": \"${REPOSITORY:-apv022/theoria}\", \"publisher\": \"$PUBLISHER\"},"
fi
export CGO_ENABLED=0 GOWORK=off

if [[ $page ]]; then
  [[ -d web/node_modules ]] || { echo "Install the packages first, in the top folder: pnpm install --frozen-lockfile" >&2; exit 1; }
  find dist -mindepth 1 ! -name .keep -delete
  (cd web && node_modules/.bin/vite build --logLevel warn)
  # The page's own list holds what is in the page. This adds what is in the program.
  go list -deps -f '{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}}{{"\t"}}{{.Dir}}{{end}}{{end}}' . | sort -u |
    while IFS=$'\t' read -r name dir; do
      line=$(printf '=%.0s' {1..78})
      printf '\n%s\n%s\n%s\n\n' "$line" "$name" "$line"
      cat "$dir"/LICEN[CS]E* 2>/dev/null || echo "(no licence file)"
    done >> dist/licences.txt
fi
[[ -f dist/index.html ]] || { echo "There is no page in apps/sol/dist. Run this without --page-built." >&2; exit 1; }

for t in "${targets[@]}"; do
  os=${t%/*} arch=${t#*/}
  out=build/theoria-$os-$arch
  mkdir -p "$out"
  GOOS=$os GOARCH=$arch go build -mod=readonly -buildvcs=false -trimpath -ldflags "-s -w -buildid= -X main.Version=$version" -o "$out/theoria" .
  {
    sed '/^  "version":/q' app.json | sed "s/^  \"version\": .*/  \"version\": \"$version\",/"
    [[ -z $updates ]] || printf '%s\n' "$updates"
    sed '1,/^  "version":/d' app.json
  } > "$out/app.json"
  cp icon.svg "$out/icon.svg"
  echo "apps/sol/$out"
done
