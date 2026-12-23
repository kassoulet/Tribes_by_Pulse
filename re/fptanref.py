# The reference values for web/js/render/libm.js's FPTAN: glibc's double tan() is what Unicorn's x87 FPTAN returns
# (the emulator's x87 transcendental helpers call the host libm), so it is the curve the port has to agree with, plus the
# camera's own 39 captured arguments as the ground truth that matters.
#
# usage: fptanref.py OUT.json   (reads ~/tmp/claude/tribes-agent/camtrack.json if it is there, for the camera cases)
import sys, os, json, math, random
from decimal import Decimal, getcontext, ROUND_HALF_EVEN

PI = Decimal('3.14159265358979323846264338327950288419716939937510582097494459230781640628620899862803482534211706798')

out = sys.argv[1]
CAP = os.path.expanduser('~/tmp/claude/tribes-agent/camtrack.json')

rand = []
random.seed(20261210)
for _ in range(4000):                        # the whole period, both signs
    rand.append(random.uniform(-3.2, 3.2))
for _ in range(1000):                        # the camera's own range: 20.944 / t with t in [26.86, 100.36]
    rand.append(random.uniform(0.19, 0.79))
for k in (1, 3, 5):                          # the cotangent branch (an odd quarter turn)
    for d in (1e-9, 1e-6, 1e-3):
        rand.append(k * math.pi / 2 - d)
rand = [x for x in rand if abs(math.cos(x)) > 1e-12]

cam = []
if os.path.exists(CAP):
    txt = open(CAP).read().replace('-Infinity', 'null').replace('Infinity', 'null').replace('NaN', 'null')
    for fr in json.loads(txt)['frames']:
        ev = fr.get('ev', [])
        A = next((e for e in ev if e.get('at') == 'A'), None)
        fo = next((e for e in ev if e.get('at') == 'focal'), None)
        if not A or not fo or not A.get('keys') or not A['keys'].get('s7'):
            continue
        t = A['keys']['s7'][0][1]
        if not (t > 1e-3):
            continue
        cam.append({'t': t, 'f38': fo['f38'], 'f3c': fo['f3c']})

def crtan(x):
    """tan(x) correctly rounded to a double, from a 70-digit Decimal: the standard the dd series is judged against."""
    getcontext().prec = 70
    t = Decimal(x)
    k = int((t / (PI / 2)).to_integral_value(rounding=ROUND_HALF_EVEN))
    r = t - k * (PI / 2)
    s = sum(((-1) ** n) * r ** (2 * n + 1) / math.factorial(2 * n + 1) for n in range(30))
    c = sum(((-1) ** n) * r ** (2 * n) / math.factorial(2 * n) for n in range(30))
    v = -c / s if k % 2 else s / c
    return float(v)


subset = rand[:1200]
json.dump({'rand': [{'x': x, 'tan': math.tan(x)} for x in rand],
           'crt': [{'x': x, 'tan': crtan(x)} for x in subset], 'cam': cam}, open(out, 'w'))
print('wrote %d random arguments (%d of them with a correctly rounded tan), %d camera cases to %s'
      % (len(rand), len(subset), len(cam), out))
