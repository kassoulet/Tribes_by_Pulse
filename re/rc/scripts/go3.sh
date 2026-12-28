#!/bin/sh
cd /home/gautier/SynologyDrive/code/current/demoports/_done/tribesfi/re/rc
export TKF=${TR:-$HOME/tmp/claude/tr}/g1020.tk.json SNAPS=${TR:-$HOME/tmp/claude/tr}/g20,${TR:-$HOME/tmp/claude/tr}/g300,${TR:-$HOME/tmp/claude/tr}/g1020,${TR:-$HOME/tmp/claude/tr}/s1150,${TR:-$HOME/tmp/claude/tr}/s1400,${TR:-$HOME/tmp/claude/tr}/s1700,${TR:-$HOME/tmp/claude/tr}/s2000 GTKF=${TR:-$HOME/tmp/claude/tr}/gU2.tk.json
[ -n "$GEN" ] && ./gen.sh >/dev/null 2>&1
TKLOG=1 TKWATCH=${TW:-99999999} nohup node run.mjs ${TR:-$HOME/tmp/claude/tr}/g1020 ${N:-2000} > "$1" 2>&1 &
