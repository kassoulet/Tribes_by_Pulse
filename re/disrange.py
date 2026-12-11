# Print a function's listing out of re/rc/code.dis (addresses are real guest address - 0x100000, as printed).
#
# usage: disrange.py ADDR [ADDR...]     each one printed from its entry to just past its first `ret`
#
# The listing stops at the first `ret` (0xc3 / 0xc2) because every routine in this binary is a single-entry function;
# add a count argument to override: disrange.py ADDR N
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
LINES = []
with open(os.path.join(HERE, 'rc', 'code.dis'), 'r', errors='replace') as f:
    for line in f:
        m = re.match(r'\s*([0-9a-f]+):\t', line)
        if m:
            LINES.append((int(m.group(1), 16), line.rstrip('\n')))

INDEX = {a: i for i, (a, _) in enumerate(LINES)}


def show(addr, limit=120):
    i = INDEX.get(addr)
    if i is None:
        print('%x: not in the listing' % addr)
        return
    print('--- %x' % addr)
    n = 0
    for a, line in LINES[i:]:
        print(line)
        n += 1
        if re.search(r'\t(ret|retn|jmp    eax)\b', line) or n >= limit:
            break


args = sys.argv[1:]
if len(args) == 2 and args[1].isdigit():
    show(int(args[0], 16), int(args[1]))
else:
    for a in args:
        show(int(a, 16))
