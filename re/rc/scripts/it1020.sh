#!/bin/sh
# regenerate + run the K=1020 snapshot (2000 golden flips); adds every "ind to non-function" target to entries.txt (iter.sh). Needs ${TR:-~/tmp/claude/tr}/{g1020*,s11*,s1400*,s1700*,s2000*,gU2.tk.json} (mk1020.sh, mksn.sh)
cd "$(dirname "$0")/.."
export TKF=${TR:-$HOME/tmp/claude/tr}/g1020.tk.json SNAPS=${TR:-$HOME/tmp/claude/tr}/g20,${TR:-$HOME/tmp/claude/tr}/g300,${TR:-$HOME/tmp/claude/tr}/g1020,${TR:-$HOME/tmp/claude/tr}/s1150,${TR:-$HOME/tmp/claude/tr}/s1165,${TR:-$HOME/tmp/claude/tr}/s1400,${TR:-$HOME/tmp/claude/tr}/s1700,${TR:-$HOME/tmp/claude/tr}/s2000 GTKF=${TR:-$HOME/tmp/claude/tr}/gU2.tk.json
./iter.sh ${TR:-$HOME/tmp/claude/tr}/g1020 ${N:-2000} ${R:-30} > ${TR:-$HOME/tmp/claude/tr}/it1020.out 2>&1
