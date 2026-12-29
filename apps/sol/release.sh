#!/usr/bin/env bash
# Prepare a signed release of the Sol app. Nothing here uploads anything.
#   apps/sol/release.sh stage  VERSION PUBLISHER DIR                       build and pack every platform into a new DIR
#   apps/sol/release.sh sign   VERSION PUBLISHER DIR --first|PREVIOUS KEY  write DIR/sol-channel.bin
#   apps/sol/release.sh verify VERSION PUBLISHER DIR --first|PREVIOUS      check it, print the install lines
# PREVIOUS is the sol-channel.bin of the release before. NO_DATA_CHANGE_FROM=1.2.3 says that this version reads and
# writes the same data as that one, which lets a paired phone ask for the update.
# SOLPUBLISH is Sol's solpublish program (go build ./cmd/solpublish in Sol's repository).
set -euo pipefail
umask 077
fail() { echo "release: $*" >&2; exit 1; }
[[ $# -ge 4 ]] || { sed -n '2,5s/^# *//p' "$0" >&2; exit 1; }
op=$1 version=$2 publisher=$3 dir=$4
here=$(cd "$(dirname "$0")" && pwd)
tool=${SOLPUBLISH:-solpublish}
repository=${REPOSITORY:-apv022/theoria}
targets=(linux/amd64 linux/arm64 darwin/amd64 darwin/arm64)
[[ $version =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "VERSION must look like 1.2.3"
[[ $publisher =~ ^[a-z2-7]{52}$ ]] || fail "PUBLISHER must be the id that sol channel new printed"

if [[ $op == stage ]]; then
  mkdir -- "$dir"
  dir=$(cd "$dir" && pwd)
  PUBLISHER=$publisher REPOSITORY=$repository "$here/build.sh" ${PAGE_BUILT:+--page-built} "$version" "${targets[@]}"
  for t in "${targets[@]}"; do
    "$tool" pack --dir "$here/build/theoria-${t/\//-}" --out "$dir/theoria-${t/\//-}.tar"
  done
  exit
fi

args=(--app theoria --version "$version" --publisher "$publisher" --repository "$repository")
for t in "${targets[@]}"; do
  file=$dir/theoria-${t/\//-}.tar
  [[ -f $file && ! -L $file ]] || fail "$file is missing"
  [[ $(tar -tf "$file") == $'app.json\nicon.svg\ntheoria' ]] || fail "$file holds something else than app.json, icon.svg and theoria"
  args+=(--artifact "${t/\//-}=$file")
done
if [[ ${5:?say --first or give the record of the release before} == --first ]]; then
  args+=(--first)
else
  args+=(--previous "$5")
  if [[ -n ${NO_DATA_CHANGE_FROM:-} ]]; then args+=(--no-data-change-from "$NO_DATA_CHANGE_FROM"); fi
fi
record=$dir/sol-channel.bin
case $op in
  sign)
    [[ ! -e $record ]] || fail "$record is there already"
    "$tool" sign "${args[@]}" --key "${6:?which key file?}" --out "$record" ;;
  verify) "$tool" verify "${args[@]}" --record "$record" ;;
  *) fail "say stage, sign or verify" ;;
esac
