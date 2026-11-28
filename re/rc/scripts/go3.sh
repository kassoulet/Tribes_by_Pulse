#!/bin/sh
cd /home/gautier/SynologyDrive/code/current/demoports/tribesfi/re/rc
export TKF=/tmp/tr/g1020.tk.json SNAPS=/tmp/tr/g20,/tmp/tr/g300,/tmp/tr/g1020,/tmp/tr/s1150,/tmp/tr/s1400,/tmp/tr/s1700,/tmp/tr/s2000 GTKF=/tmp/tr/gU2.tk.json
[ -n "$GEN" ] && ./gen.sh >/dev/null 2>&1
TKLOG=1 TKWATCH=${TW:-99999999} nohup node run.mjs /tmp/tr/g1020 ${N:-2000} > "$1" 2>&1 &
