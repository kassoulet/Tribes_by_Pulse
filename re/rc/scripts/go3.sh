#!/bin/sh
cd /home/gautier/SynologyDrive/code/current/demoports/tribesfi/re/rc
export TKF=${TR:-/tmp/tr}/g1020.tk.json SNAPS=${TR:-/tmp/tr}/g20,${TR:-/tmp/tr}/g300,${TR:-/tmp/tr}/g1020,${TR:-/tmp/tr}/s1150,${TR:-/tmp/tr}/s1400,${TR:-/tmp/tr}/s1700,${TR:-/tmp/tr}/s2000 GTKF=${TR:-/tmp/tr}/gU2.tk.json
[ -n "$GEN" ] && ./gen.sh >/dev/null 2>&1
TKLOG=1 TKWATCH=${TW:-99999999} nohup node run.mjs ${TR:-/tmp/tr}/g1020 ${N:-2000} > "$1" 2>&1 &
