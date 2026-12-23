#!/bin/sh
# re/rc/gen.sh : recompile the code object of Tribes.exe -> js/tribes.gen.mjs (needs flat.bin, code.dis, code.fix; see NOTES session 4/5)
cd "$(dirname "$0")" || exit 1
ENTRIES=${ENTRIES:-$(cat entries.txt)}
export ENTRIES; python3 mk_fix.py ${FLAT:-flat.bin} code.dis code.fix >/dev/null
python3 -c "
import json,os
v=os.environ.get('VTP','')
if os.environ.get('TKF'): v+=''.join('@@%x=while(R.tk(0x%x,eax,ecx,edx,ebx,esp,ebp,esi,edi))R.H.isr();'%(a,a) for a in sorted({q[0] for q in json.load(open(os.environ['TKF']))}))
open(os.environ.get('TR','$HOME/tmp/claude/tr')+'/patches.all','w').write(open('patches.env').read().strip()+v)"
PATCHFILE=${TR:-$HOME/tmp/claude/tr}/patches.all SNAPS=${SNAPS:-${TR:-$HOME/tmp/claude/tr}/d20} HIST=$HIST FLAT=${FLAT:-flat.bin} RANGE=110000-187000 NATIVES="$(cat natives.env)" python3 x86js.py js/tribes.gen.mjs code.dis code.fix -- 111368 177c29 ${ENTRIES} | grep -v '^called'
