#!/bin/sh
# regenerate + run the K=1020 snapshot (2000 golden flips); adds every "ind to non-function" target to entries.txt (iter.sh). Needs /tmp/tr/{g1020*,s11*,s1400*,s1700*,s2000*,gU2.tk.json} (mk1020.sh, mksn.sh)
cd "$(dirname "$0")/.."
export TKF=/tmp/tr/g1020.tk.json SNAPS=/tmp/tr/g20,/tmp/tr/g300,/tmp/tr/g1020,/tmp/tr/s1150,/tmp/tr/s1165,/tmp/tr/s1400,/tmp/tr/s1700,/tmp/tr/s2000 GTKF=/tmp/tr/gU2.tk.json
./iter.sh /tmp/tr/g1020 ${N:-2000} ${R:-30} > /tmp/tr/it1020.out 2>&1
