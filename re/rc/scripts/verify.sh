#!/bin/sh
# verify.sh: re-run the three snapshots against their goldens with the current js/tribes.gen.mjs (output: ${TR:-/tmp/tr}/v20.out v300.out v1020.out)
cd "$(dirname "$0")/.."
export SNAPS=${TR:-/tmp/tr}/g20,${TR:-/tmp/tr}/g300,${TR:-/tmp/tr}/g1020,${TR:-/tmp/tr}/s1150,${TR:-/tmp/tr}/s1165,${TR:-/tmp/tr}/s1400,${TR:-/tmp/tr}/s1700,${TR:-/tmp/tr}/s2000
TKF=${TR:-/tmp/tr}/g20.tk.json node run.mjs ${TR:-/tmp/tr}/g20 1001 > ${TR:-/tmp/tr}/v20.out 2>&1 &
TKF=${TR:-/tmp/tr}/g300.tk.json node run.mjs ${TR:-/tmp/tr}/g300 500 > ${TR:-/tmp/tr}/v300.out 2>&1 &
TKF=${TR:-/tmp/tr}/g1020.tk.json node run.mjs ${TR:-/tmp/tr}/g1020 ${N:-2000} > ${TR:-/tmp/tr}/v1020.out 2>&1 &
wait
