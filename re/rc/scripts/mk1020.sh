#!/bin/sh
cd /home/gautier/SynologyDrive/code/current/demoports/tribesfi/re/rc
python3 snap.py 1020 ${TR:-/tmp/tr}/g1020 2000 > ${TR:-/tmp/tr}/g1020snap.log 2>&1 &
wait
python3 tkpos.py 1020 2000 ${TR:-/tmp/tr}/g1020 > ${TR:-/tmp/tr}/g1020tk.log 2>&1
