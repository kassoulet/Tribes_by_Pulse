# Tribes (Melon Dezign / Pulse, 1997) — asm worth reading

All addresses are linear addresses of the unpacked program (`re/rc/code.dis`; image loaded by the demo's own PMODE/W
stub). Register use is Watcom C/C++32 for DOS: integer arguments in EAX, EDX, EBX, ECX, then the stack; a float result
comes back on the x87 stack; `ret n` pops the stack arguments. The routines below are the object-animation stage that
this port follows, and every listing was cut from the disassembly of the running program.

What is verified: the listings, the constants (read from the image) and the arithmetic where it says so — the numbers
come from the emulator captures in `re/objstack.py` and the tests in `web/tools/`. Where a purpose is inferred it says
so.

---

## 1. Three coordinates, one coefficient ladder (0x1309b3, the position track)

The object's position between two keys is a Hermite curve, so each coordinate is
`h00*p0 + h01*p1 + h10*out0 + h11*in1`. The obvious code builds the four coefficients once per coordinate; this one
builds them once, in one x87 stack, and then walks the three coordinates reusing them:

```
1309b3: fld  st(0)                  ; t (the key search's factor, left on the stack)
1309b5: fmul st,st(1)               ; t^2
1309bd: fld  st(0)
1309bf: fmul st,st(2)               ; t^3
1309ca: fld  dword [0x191074]       ; 2.0f
1309d0: fld  st(2)                  ; t^2
1309d2: fmul st,st(1)               ; 2t^2
1309db: fld  st(2)
1309dd: fmulp st(2),st              ; 2 + t^3
1309e1: fld  st(2)
1309e3: fmul dword [0x19107c]       ; -2t^3
1309ec: fld  st(4)
1309ee: fmul dword [0x191078]       ; 3t^2
1309ff: fstp dword [esp+0xc8]       ; 3t^2 on the stack for a moment
130a06: fadd dword [esp+0xc8]       ; ...
130a10: fst  dword [esp+0xd0]       ; coefficient for key i+1's position
130a17: fmul dword [esi+0x4]
...
130a3c: fstp dword [esp+0xcc]       ; coefficient for key i's position
130a45: fld  dword [esp+0xcc]
130a4c: fmul dword [eax+0x4]        ; * key i's x
130a57: fst  dword [esp+0xd4]       ; coefficient for key i's out tangent
130a5e: fmul dword [eax+0x1c]
130a67: fst  dword [esp+0xd8]       ; coefficient for key i+1's in tangent
130a6e: fmul dword [esi+0x10]
130a73: fstp dword [ecx+0x198]      ; x
```

The four coefficients are stored **as float32** at `[esp+0xcc..0xd8]` and then reloaded, so the evaluation sees
rounded weights, which is what makes them reproducible: the capture reads those slots directly and gets
`0.99331, 0.00669, 0.0435, -0.00219` for `t = 0.048`, i.e. `1+2t^3-3t^2`, `3t^2-2t^3`, `t+t^3-2t^2`, `t^3-t^2` — the
constant 2.0f at 0x191074, 3.0f at 0x191078 and 0x19107c = **-2.0f** produce the textbook basis, and the ladder is
shared with the camera path (0x130fd0).

The three coordinates then run through the *same* four weights, one after the other (0x130a79..0x130adb), each store
narrowing to float32. There is no vector unit anywhere in this program: the parallelism is in the x87 stack, which
holds all four coefficients at once while a coordinate is accumulated.

## 2. The matrix whose last row is the position (0x130a73 vs 0x130ae1)

`[rec+0x168]` is a row-major 4x4. Its last row is written by the position store above — `[rec+0x198]` is
`[rec+0x168 + 0x30]`, the same memory — and `[rec+0x1a4] = 1.0f` closes it. So the routine never has to copy the
position into its transform:

```
130a73: fstp dword [ecx+0x198]      ; x, i.e. matrix[3][0]
130ab1: fstp dword [ecx+0x19c]      ; y
130adb: fstp dword [ecx+0x1a0]      ; z
130acd: mov  dword [ecx+0x1a4],0x3f800000   ; 1.0f
```

The scale multiply then exploits the same overlap. 0x130b0e builds an identity in `[esp+0x40]` and 0x130b13..0x130b2d
puts the object's three scale factors on its diagonal; `0x133b2c` multiplies the record's matrix by it
(`out = B * A`, EAX = A, EDX = B, EBX = out):

```
130b8a: call 0x133b2c               ; [rec+0x168] = scale * old
```

Because the scale's last row is `(0,0,0,1)`, the product leaves the bottom row — the position — untouched, and multiplies
only the rotation. When `[rec+0x98]` (the z scale) is zero the whole third row comes out zero, which is why some
captured matrices look degenerate.

The two remaining matrices are the object's placement and its inverse: `[rec+0xe8] = [rec+0x44] * [rec+0x168]`
(0x130b7d, the same product routine, with `[rec+0x44]` the instance matrix) and `[rec+0x128] = 0x13416c([rec+0xe8])`,
a reciprocal-determinant 3x3 inverse with the reciprocal rounded to float32 once (0x134193..0x1341cc) and one multiply
per element. Then 0x1339b0 copies the record's 16 floats into the class table at
`[0x1a145c] + ([rec+0x1ba] >> 16) * 0x4d + 5`; the record is not written back (measured: `+0x168` is unchanged across
that call).

## 3. A key search that never bounds-checks (0x12f90c, 0x130248)

Key arrays carry a sentinel copy of key 0 at index 0 and two records with times 65534 and 65535 at the end, so the
search can walk without testing against a count:

```
12f90c: ...            ; i = the caller's cursor
12f92d: cmp [key(i)], time ; if the cursor is past the time, step back
12f94a: loop: dec i / cmp key(i).time, time / ja loop
12f968: loop: cmp key(i).time, time / jae done
              cmp key(i+1).time, time / jb next
```

The index comes in from `[rec+0xd0]` (the object's own cursor, so a frame costs a step or two) and goes back out
through the global `0x1c3c98`, which is how the caller learns it: the x87 factor is returned on the stack but the index
has no register left for it. 0x130248 then narrows the bracketing times to integers with `frndint` under control word
0x1f3f — set to truncate — and stores the factor as float32:

```
130248: ...            ; [rec+0xd8] = trunc(key(i+1).time), [rec+0xdc] = trunc(key(i).time)
130384: fsub           ; [rec+0xd4] = d8 - dc  (float32)
13038a: fdiv           ; [rec+0xe0] = (time - dc) / d4
```

There is a second path guarded by bit 4 of `[rec+0x1b9]`, which wraps the factor with a `fprem` loop at 0x140c42; it
never fired in 45 captured calls, so the port leaves it out.

## 4. The class call, and the one product that must come first

The tail opens with a dispatch on `[rec+0x1bc] >> 16` (read at 0x130b31, after the basis and the position are in
place), and the slot it names is used twice: once as a function, once as a matrix.

```
130b31: mov eax,[ecx+0x1bc] / sar eax,0x10 / cmp eax,-1 / je 130b6a
130b3f: imul edx,eax,0x4d
130b42: mov ebx,[0x1a145c]                  ; the class table
130b48: mov eax,[edx+ebx+0x45]              ; the callee's record, in eax
130b4c: push DWORD PTR [esp+0xf8]           ; the frame stamp, as the one stack argument
130b53: call [edx+ebx+0x49]                 ; the slot's own update
130b57: mov eax,[0x1a145c] / add eax,edx / add eax,5
130b5e: mov ebx,edi                         ; out = edi, still +0x168
130b63: mov edx,edi                         ; B  = +0x168
130b65: call 0x133b2c                       ; +0x168 = (+0x168) * [slot+5]
```

Two details the probe at 0x130b53 / 0x130b65 / 0x130b6a settled. The pointer at 0x130b57 is *reloaded and recomputed*
after the call, so the matrix comes from the slot as the update left it: the update rewrote it in 5 of the 38 captured
calls (a mesh slot publishes its own matrix, 0x13080e), and using the pre-call copy fails those 5. And the function
pointer is 0x130434 on all 38 — the mesh animation itself, called on the class's own record with `eax`, not on this
record. There is no third routine to port; the product is the whole of the class's contribution here, and it
reproduces the store at 0x130b6a bit-exactly 38/38 with `mul4(basis, slotMatrix)`.

Immediately after it come the two products that were already there — and their order is a trap the unit-scale
records hid:

```
130b70: lea edx,[ecx+0x44]
130b73: lea esi,[ecx+0x168]
130b79: mov ebx,edi                         ; out = +0xe8
130b7b: mov eax,esi                         ; A  = +0x168  (unscaled)
130b7d: call 0x133b2c                       ; +0xe8 = (+0x44) * (+0x168)
130b82: lea edx,[esp+0x40]                  ; the scale matrix
130b86: mov ebx,esi / mov eax,esi
130b8a: call 0x133b2c                       ; +0x168 = scale * (+0x168)
```

`+0xe8` is taken from the matrix *before* 0x130b8a, 19 bytes earlier in the listing: a port that computes it after
the scale product is right only while the scale is 1. It was, on all 7 earlier captured records; the class records
are not always (0.625 in one scene), and e8 then misses by that factor. With the order fixed and the class product
in place, +0x168, +0xe8 and +0x128 match on **45/45** records (7 class-free, 38 class), 16 floats each.

What is still not modelled: 0x130248's `[rec+0x1b9]` bit-4 `fprem` wrap (0x140c42). It has never fired in 45 captured
calls, so there is nothing to check a port against.
