#!/bin/sh
# regenerate + run the K=1020 snapshot (2000 golden flips); adds every "ind to non-function" target to entries.txt (iter.sh). Needs ${TR:-/tmp/tr}/{g1020*,s11*,s1400*,s1700*,s2000*,gU2.tk.json} (mk1020.sh, mksn.sh)
cd "$(dirname "$0")/.."
export TKF=${TR:-/tmp/tr}/g1020.tk.json SNAPS=${TR:-/tmp/tr}/g20,${TR:-/tmp/tr}/g300,${TR:-/tmp/tr}/g1020,${TR:-/tmp/tr}/s1150,${TR:-/tmp/tr}/s1165,${TR:-/tmp/tr}/s1400,${TR:-/tmp/tr}/s1700,${TR:-/tmp/tr}/s2000 GTKF=${TR:-/tmp/tr}/gU2.tk.json
./iter.sh ${TR:-/tmp/tr}/g1020 ${N:-2000} ${R:-30} > ${TR:-/tmp/tr}/it1020.out 2>&1
