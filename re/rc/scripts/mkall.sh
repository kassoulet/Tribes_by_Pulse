#!/bin/sh
# mkall.sh: regenerate every emulator file the checks need into $TR (default ~/tmp/claude/tr): goldens g20 (1001 flips), g300 (500), g1020 (2000) with their tick files,
# the patch-site snapshots s1150/s1165/s1400/s1700/s2000 and the union tick file gU2.tk.json for gen.sh (GTKF). Deterministic; ~1 h wall with all jobs in parallel
# (g1020 is the long one). Needs Python with unicorn (~/venv).
TR=${TR:-$HOME/tmp/claude/tr}; mkdir -p $TR; export PATH=$HOME/venv/bin:$PATH
cd "$(dirname "$0")/.."
python3 snap.py 20 $TR/g20 1001 > $TR/g20snap.log 2>&1 &
python3 tkpos.py 20 1001 $TR/g20 > $TR/g20tk.log 2>&1 &
python3 snap.py 300 $TR/g300 500 > $TR/g300snap.log 2>&1 &
python3 tkpos.py 300 500 $TR/g300 > $TR/g300tk.log 2>&1 &
python3 snap.py 1020 $TR/g1020 2000 > $TR/g1020snap.log 2>&1 &
python3 tkpos.py 1020 2000 $TR/g1020 > $TR/g1020tk.log 2>&1 &
for k in 1150 1165 1400 1700 2000; do python3 snap.py $k $TR/s$k 1 > $TR/s$k.log 2>&1 & done
wait
python3 -c "import json,sys; json.dump([q for f in sys.argv[1:] for q in json.load(open(f))],open('$TR/gU2.tk.json','w'))" $TR/g20.tk.json $TR/g300.tk.json $TR/g1020.tk.json
echo done
