#!/bin/bash
# helpers/all_fonts.sh ["Text" ...] : builds each text in every font and both join modes, all in one parallel
# batch (P=24 jobs), one line each: error, or jFailed / tooBig / non-manifold counts and LOST letters.
# Use \n for a new line. QUIET=1 prints only lines with a problem.
cd "$(dirname "$0")/.."
[ $# -eq 0 ] && set -- "Lauzon's\nPub"
one() {
  o=$(J=$3 BIG=1 node helpers/test_build.mjs "$1" "$2" 2>&1)
  e=$(grep -m1 -oE "(Type|Range|Runtime)?Error: .{0,60}|Aborted" <<<"$o")
  r="${e:-$(grep -oE '"jFailed":[0-9]+|"tooBig":[0-9]+' <<<"$o" | tr '\n' ' ')$(grep -oE 'non-manifold pieces [0-9]+' <<<"$o") $(grep -oE 'LOST letters.*' <<<"$o")}"
  if [ -n "$QUIET" ] && grep -qE '^"jFailed":0 "tooBig":0 non-manifold pieces 0 *$' <<<"$r"; then return; fi
  printf "%-16s %-22s %-8s %s\n" "$1" "$2" "$3" "$r"
}
export -f one
for t in "$@"; do for f in app/fonts/*.svg; do f=$(basename "$f" .svg); for j in bottom nearest; do printf '%s\t%s\t%s\n' "$t" "$f" "$j"; done; done; done |
  xargs -P "${P:-24}" -d '\n' -I{} bash -c 'IFS=$'"'"'\t'"'"' read -r t f j <<<"{}"; one "$t" "$f" "$j"' | sort
