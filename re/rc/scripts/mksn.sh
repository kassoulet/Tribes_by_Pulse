#!/bin/sh
cd /home/gautier/SynologyDrive/code/current/demoports/_done/tribesfi/re/rc
for k in 1150 1400 1700 2000; do python3 snap.py $k ${TR:-$HOME/tmp/claude/tr}/s$k 1 > ${TR:-$HOME/tmp/claude/tr}/s$k.log 2>&1 & done
wait
