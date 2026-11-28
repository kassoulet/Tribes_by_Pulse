#!/bin/sh
# verify.sh: re-run the three snapshots against their goldens with the current js/tribes.gen.mjs (output: /tmp/tr/v20.out v300.out v1020.out)
cd "$(dirname "$0")/.."
export SNAPS=/tmp/tr/g20,/tmp/tr/g300,/tmp/tr/g1020,/tmp/tr/s1150,/tmp/tr/s1165,/tmp/tr/s1400,/tmp/tr/s1700,/tmp/tr/s2000
TKF=/tmp/tr/g20.tk.json node run.mjs /tmp/tr/g20 1001 > /tmp/tr/v20.out 2>&1 &
TKF=/tmp/tr/g300.tk.json node run.mjs /tmp/tr/g300 500 > /tmp/tr/v300.out 2>&1 &
TKF=/tmp/tr/g1020.tk.json node run.mjs /tmp/tr/g1020 ${N:-2000} > /tmp/tr/v1020.out 2>&1 &
wait
