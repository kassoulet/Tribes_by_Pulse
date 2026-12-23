#!/bin/sh
# verify.sh: re-run the three snapshots against their goldens with the current js/tribes.gen.mjs (output: ${TR:-~/tmp/claude/tr}/v20.out v300.out v1020.out)
cd "$(dirname "$0")/.."
export SNAPS=${TR:-$HOME/tmp/claude/tr}/g20,${TR:-$HOME/tmp/claude/tr}/g300,${TR:-$HOME/tmp/claude/tr}/g1020,${TR:-$HOME/tmp/claude/tr}/s1150,${TR:-$HOME/tmp/claude/tr}/s1165,${TR:-$HOME/tmp/claude/tr}/s1400,${TR:-$HOME/tmp/claude/tr}/s1700,${TR:-$HOME/tmp/claude/tr}/s2000
TKF=${TR:-$HOME/tmp/claude/tr}/g20.tk.json node run.mjs ${TR:-$HOME/tmp/claude/tr}/g20 1001 > ${TR:-$HOME/tmp/claude/tr}/v20.out 2>&1 &
TKF=${TR:-$HOME/tmp/claude/tr}/g300.tk.json node run.mjs ${TR:-$HOME/tmp/claude/tr}/g300 500 > ${TR:-$HOME/tmp/claude/tr}/v300.out 2>&1 &
TKF=${TR:-$HOME/tmp/claude/tr}/g1020.tk.json node run.mjs ${TR:-$HOME/tmp/claude/tr}/g1020 ${N:-2000} > ${TR:-$HOME/tmp/claude/tr}/v1020.out 2>&1 &
wait
