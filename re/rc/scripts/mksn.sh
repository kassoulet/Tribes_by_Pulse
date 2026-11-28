#!/bin/sh
cd /home/gautier/SynologyDrive/code/current/demoports/tribesfi/re/rc
for k in 1150 1400 1700 2000; do python3 snap.py $k /tmp/tr/s$k 1 > /tmp/tr/s$k.log 2>&1 & done
wait
