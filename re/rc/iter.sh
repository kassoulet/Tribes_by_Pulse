#!/bin/sh
# iter.sh SNAP N [ROUNDS]: regenerate + run; every "ind to non-function 0xT" target is appended to entries.txt (mk_fix is not needed unless the listing desyncs)
cd "$(dirname "$0")"; for i in $(seq ${3:-30}); do TKF=${GTKF:-$TKF} ./gen.sh >/dev/null 2>&1; node run.mjs $1 $2 > ${TR:-$HOME/tmp/claude/tr}/iter.out 2>&1
 t=$(grep -o 'ind to non-function 0x[0-9a-f]*' ${TR:-$HOME/tmp/claude/tr}/iter.out | head -1 | sed 's/.*0x//'); [ -z "$t" ] && break; echo "+$t"; echo " $t" >> entries.txt; done; head -8 ${TR:-$HOME/tmp/claude/tr}/iter.out | cut -c1-200
