# Tribes (Melon Dezign / Pulse, 1997): asm worth reading

Tribes is a Watcom C program for a DOS extender, with hand-written assembly where the pixels are made. This page shows fourteen
pieces of the original code: first the inner loops, then the stages in front of them, then the picture effects, and last some
compiled C whose data layout is the interesting part.

**About the listings.** Addresses are linear addresses of the loaded program (code from 0x110000, data from 0x190000). Every
instruction was disassembled with `objdump` from `re/rc/flat.bin`, the memory image that the port's offline reference uses. That image was
compared with `Tribes.exe` itself, loaded and relocated by `re/le.py`: 0 different bytes in 485,827 of code and 268,048 of data. The
comments are ours. `...` marks skipped lines. Memory operands at a fixed address are written `[0x...]`.

**What is fact and what is reading.** What the code does was checked by porting it: the README lists the tests. *Why* it was written that way
is our reading, and says so. Nobody timed the original on a Pentium for this page.

**Odd constants.** Much of this code writes into itself. In the file the places to be overwritten hold dummies: 0xbc614e is 12345678,
0x1869f is 99999, 0x33d13 is 212243, 0xc is 12. In a listing they mean "filled in at run time".

| # | piece | address |
|---|---|---|
| 1 | Textured pixel, steps written into the code | 0x145eb7 |
| 2 | Perspective pixel, two values in one register | 0x145276 |
| 3 | Float to fixed point by adding a large number | 0x1458c4, 0x115242 |
| 4 | Flat runs, the odd pixel kept in the carry | 0x142c60 |
| 5 | Depth sort with two list pushes per triangle | 0x15acf5, 0x12e07c, 0x14c5b8 |
| 6 | Outcodes with integer compares on floats | 0x15a894, 0x15a9a7 |
| 7 | 1/sqrt from 128 bytes | 0x15ac3e |
| 8 | Cross-fade of two pictures in one pass | 0x115958, 0x1159c0 |
| 9 | Adding two 16-bit colours with saturation | 0x129a08 |
| 10 | Particles: random numbers and removal | 0x1165d0, 0x116a1e, 0x116674 |
| 11 | The zoom trail | 0x118d17 |
| 12 | A key search without a count | 0x12f90c |
| 13 | One set of curve weights for x, y and z | 0x1309b3 |
| 14 | A matrix that already holds the position | 0x130b31 |

---

## 1. A textured pixel in nine instructions (0x145eb7)

The affine texture loop draws every textured triangle that does not need perspective correction. Textures are 256x256 pixels of 16 bits.

```
145eb7: mov    ax,word [ecx*2+0xbc614e]          ; texel; base address patched in
145ebf: add    esi,0xbc614e                      ; u fraction += step (patched)
145ec5: adc    cl,0xc                            ; u whole part, with the carry
145ec8: mov    word [edi+edx*2],ax               ; pixel
145ecc: add    ebx,0xbc614e                      ; v fraction += step (patched)
145ed2: adc    ch,0xc                            ; v whole part, with the carry
145ed5: nop
145ed6: inc    edx                               ; edx runs from -width to 0
145ed7: jne    0x145eb7
145ed9: ret
```

u lives in `cl` (whole part) and `esi` (fraction), v in `ch` and `ebx`. `cl` and `ch` are the two low bytes of `ecx`, so **the two
whole parts, side by side, already are the texture index** `v*256 + u`. No shift, no mask, no addition. Both also wrap at 256 by
themselves, so a texture repeats at no cost.

The loop also needs a destination, a counter, two fractions, the index and the texel: six registers in all. There is no room for four steps and the texture address, so the setup writes them into the instructions:

```
1458be: mov    dword [0x145ebb],ecx              ; texture base  -> 0x145eb7
...
145931: mov    [0x145ec1],eax                    ; u step, fraction  -> 0x145ebf
145936: shl    ebx,0x10
145939: mov    byte [0x145ec7],cl                ; u step, whole     -> 0x145ec5
14593f: shr    edx,0x10
145942: mov    dword [0x145ece],ebx              ; v step, fraction  -> 0x145ecc
145948: mov    byte [0x145ed4],dl                ; v step, whole     -> 0x145ed2
```

In an affine triangle the steps are the same on every row, so this happens once per triangle, not once per row.

This loop ran 13.8 % of the instructions of a measured scene 1 frame (`re/NOTES.md`). Port: `web/js/render/affine.js`, `web/js/render/span.js`.

## 2. A perspective pixel that hides the texel in a step (0x145276)

Grounds, cliffs, the eye and the girl of part 2 are drawn with perspective correction: the exact texture position is computed every 16
pixels, and the loop steps in a straight line between. Now the steps change every 16 pixels, and patching code that often would be slow
(our reading). So they have to be in registers, and there are not enough of them.

```
145266: fld    dword [0x1962d4]                  ; 1.0
14526c: fdiv   st,st(1)                          ; 1/w for the next block: started here
14526e: mov    edx,0xfffffff0                    ; 16 pixels
145273: add    edi,0x20                          ; 32 bytes on
145276: mov    ax,word [ecx*2+0xbc614e]          ; texel into the low half of the u step
14527e: add    esi,eax                           ; u fraction += step (and the texel)
145280: adc    cl,bl                             ; u whole part
145282: mov    word [edi+edx*2],ax               ; pixel
145286: add    ebp,ebx                           ; v fraction += step
145288: adc    ch,bh                             ; v whole part
14528a: nop
14528b: inc    edx
14528c: jne    0x145276
```

`eax` does two jobs. Its upper half is the fraction of the u step; its lower half receives the texel. `add esi,eax` therefore adds the
texel to the coordinate too, but 16 bits below the part that counts. `ebx` does three jobs: v's fraction step in the upper half, and the whole
steps of u and v in `bl` and `bh`.

The dirt is not quite harmless: now and then the texels in the low half add up to a carry, and the coordinate moves by 1/65536 of a texel. So a
pixel's position depends a little on the colours drawn before it. The port has to repeat that to be exact, and does (`web/js/render/span.js`).

Two more details:

- The `fdiv` for the *next* block stands right before the loop; its result is first used after it. A Pentium can run integer
  instructions while a division is under way, so the 16 pixels are drawn during the division (our reading).
- The step is a difference over 16 pixels. Instead of dividing by 16, the code converts it with a constant 16 times larger than usual (next
  section), and the division is done by the encoding.

This loop and its copies (0x145308, 0x145364) ran 37.6 % of a scene 1 frame's instructions. Port: `web/js/render/rowLoop.js`.

## 3. Float to fixed point by adding a large number (0x1458c4, 0x115242)

Converting a float to an integer with `fistp` is slow on a Pentium. The rasterisers add a constant instead, store a double and read half of
it back:

```
1458c4: fld    dword [edi+0x24]                  ; y of a vertex, a float
1458c7: fadd   dword [0x196428]                  ; + 103079215104.0  (1.5 * 2^36)
1458cd: fld    dword [ebp+0x24]                  ; y of another vertex
1458d0: fadd   dword [0x196428]
1458d6: fxch   st(1)
1458d8: fstp   qword [0x196440]                  ; stored as a double
1458de: fstp   qword [0x196448]
...
14594e: mov    ebx,dword [0x196440]              ; its low half: y in 16.16 fixed point
145954: mov    ecx,dword [0x196448]
14595a: add    ebx,0xfff0                        ; round up (almost)
145960: add    ecx,0xfff0
145966: shr    ebx,0x10                          ; first row
```

A double has 52 bits after the leading one. At a size of 2^36 the last of them is worth 2^-16, so after the addition the low 32 bits of the double
**are** the 16.16 number. The 1.5 instead of 1 keeps the leading bit in place for negative values too. In the perspective loop the constant is
1.5 * 2^40 ([0x1963bc]): everything moves four bits, which is the division by 16 of the last section.

The routine that packs a colour takes the idea further. It converts three floats (0 = black, 1 = full) at once, scales them to 5, 6 and 5 bits by
the choice of constant, and clamps:

```
115242: fadd   dword [0x194750]                  ; red   + 3 * 2^46
115248: fxch   st(1)
11524a: fadd   dword [0x194754]                  ; green + 3 * 2^45
115250: fxch   st(2)
115252: fadd   dword [0x194750]                  ; blue  + 3 * 2^46
115258: fxch   st(1)
11525a: fstp   qword [0x194734]
115260: fstp   qword [0x194744]
115266: fstp   qword [0x19473c]
11526c: mov    eax,[0x194734]
115271: push   ebx
115272: cmp    eax,0x1f
115275: jbe    0x11527d                          ; unsigned
115277: mov    eax,0x1f
11527c: nop
11527d: shl    eax,0xb
```

At 3 * 2^46 the last bit of a double is worth 1/32, at 3 * 2^45 it is 1/64: the multiplication by 32 or 64 is in the constant. The clamp needs one
comparison for both ends, because `jbe` is unsigned: a negative value looks like a huge one. It then becomes 31, not 0, so the
trick relies on colours never being negative. Port: `packShade` in `web/js/data/ramp.js`.

This needs the FPU at 53 bits of precision, which Watcom's start-up code sets (control word 0x127f).

## 4. Flat runs: the odd pixel waits in the carry (0x142c60)

A run of one colour is filled two pixels at a time; `eax` holds the 16-bit colour twice.

```
142c60: mov    ebx,0x2
142c65: test   ebx,edi                           ; is bit 1 of the address set?
142c67: je     0x142c71
142c69: mov    word [edi],ax                     ; yes: one pixel, now aligned
142c6c: add    edi,ebx
142c6e: dec    ecx
142c6f: je     0x142c87
142c71: shr    ecx,1                             ; pairs; the odd pixel goes to the carry
142c73: je     0x142c84
142c75: sbb    esi,esi                           ; carry -> mask, safe from the loop's flags
142c77: add    ebx,ebx                           ; step 2 -> 4
142c79: mov    dword [edi],eax                   ; two pixels
142c7b: add    edi,ebx
142c7d: dec    ecx
142c7e: jne    0x142c79
142c80: test   esi,esi                           ; one left?
142c82: je     0x142c87
142c84: mov    word [edi],ax
```

Small, but nothing is wasted. `ebx` = 2 is first the bit to test in the address, then the step for one pixel, and doubled it is the step for two.
`shr ecx,1` divides and tests "odd" in one go, and `sbb esi,esi` keeps the answer until after the loop. Port: `web/js/render/flatsetup.js`.

## 5. Sorting the triangles without comparing any (0x15acf5, 0x12e07c, 0x14c5b8)

The demo has no z-buffer. It draws the triangles from far to near, so all of them, thousands in the big scenes, must be sorted in each frame.
First the depth, a float, becomes a 20-bit key:

```
15acf5: fstp   dword [0x196c88]                  ; depth
15acfb: mov    eax,[0x196c88]                    ; its bits as an integer
15ad00: nop
15ad01: test   eax,eax
15ad03: jns    0x15ad0a
15ad05: xor    eax,0xffffffff                    ; negative: all bits flipped
15ad08: jmp    0x15ad0f
15ad0a: or     eax,0x80000000                    ; positive: top bit set
15ad0f: shr    eax,0xc                           ; the 20 upper bits
15ad12: mov    edx,esi                           ; the triangle
15ad14: call   0x12e07c
```

The bits of positive floats, read as integers, are in the same order as the floats. Negative ones are in reverse order, so they are flipped. After
that, one unsigned order covers all of them. The insertion takes the **low** 10 bits of the key as a bucket and keeps the high 10 bits:

```
12e086: mov    ecx,eax
12e088: sar    eax,0xa                           ; high 10 bits
12e08b: and    ecx,0x3ff                         ; low 10 bits: the bucket
...
12e0a7: mov    edx,dword [0x1c3c30]              ; next free node (16 bytes each)
12e0ad: mov    dword [edx],ebx                   ; the triangle
12e0af: lea    ebx,[ecx*4+0x0]
12e0b6: mov    ecx,dword [ebx+0x1c2c30]          ; old head of the bucket ...
12e0bc: mov    dword [edx+0x8],ecx               ; ... is linked behind it
12e0bf: mov    dword [edx+0x4],eax               ; high bits, for pass 2
12e0c2: mov    dword [ebx+0x1c2c30],edx          ; the node is the new head
12e0c8: add    edx,0x10
12e0cb: mov    dword [0x1c3c30],edx
```

When all are in, the second pass goes through the 1024 buckets from 0 up and pushes each node into a second set of 1024 lists, by the high bits:

```
14c5eb: mov    eax,dword [eax+0x8]               ; next node of this bucket
14c5ee: mov    edi,dword [edx*4+0x1c3cf0]        ; head of the list for the high bits
14c5f5: mov    dword [esi+0xc],edi               ; linked behind the node (a second link field)
14c5f8: mov    dword [edx*4+0x1c3cf0],esi        ; the node is the new head
14c5ff: mov    edx,dword [eax+0x4]               ; high bits of the next node
14c602: mov    esi,eax
14c604: test   eax,eax                           ; was there one?
14c606: jne    0x14c5eb
```

A list hands back last what was pushed first. So in each final list the nodes with the largest low bits come first, and the drawing loop,
which goes from list 1023 down to 0 (0x132a73), gets everything from far to near. Two passes reverse the order twice, so triangles with equal keys
keep the order they came in.

This is a radix sort with two 10-bit digits on linked lists (our name for it). A triangle costs two list pushes, however many there are, and is never moved. 0x14c5ff
also reads through the link before testing it for zero; at address 4 there is memory, so nobody notices.

Checked against the original: 400 of 400 keys, and the final lists of three frames. Port: `web/js/render/objtable.js`, `web/js/render/walk.js`.

## 6. Vertices once per frame, and floats compared as integers (0x15a894, 0x15a9a7)

Triangles share their corners. Each vertex carries the number of the frame in which it was last transformed:

```
15a894: mov    eax,dword [esi+ecx*4+0x30]        ; a corner of the triangle
15a898: mov    ebp,dword [0x1a13ec]              ; this frame's stamp
15a89e: mov    ebx,dword [eax+0x40]
15a8a1: cmp    ebx,ebp                           ; done already for another triangle?
15a8a3: je     0x15aa8d
15a8a9: mov    dword [eax+0x40],ebp              ; mark it, then transform it
```

There is no "clear all marks" at the start of a frame: the stamp changes instead.

Then the vertex is tested against the four sides of the view. `eax` and `ebx` hold the bits of the floats x and y, `ecx` and `edx` those of
the limits, which are positive:

```
15a9a7: cmp    eax,ecx                           ; x >= limit ?
15a9a9: jl     0x15a9af
15a9ab: or     ebp,0x1                           ; bit 0: out on one side
15a9ae: nop
15a9af: cmp    ebx,edx                           ; y >= limit ?
15a9b1: jl     0x15a9b7
15a9b3: or     ebp,0x4
15a9b6: nop
15a9b7: xor    eax,0x80000000                    ; -x
15a9bc: xor    ebx,0x80000000                    ; -y
15a9c2: cmp    eax,ecx                           ; -x >= limit ?
15a9c4: jl     0x15a9ca
15a9c6: or     ebp,0x2                           ; bit 1: out on the other side
```

A comparison on the 1997 x87 is `fcomp`, `fnstsw ax`, `sahf` and a jump. Here it is one `cmp`, which gives the right answer because the limit is positive:
among positive floats the integer order is the float order, and a negative float is a negative integer. Changing a float's sign is one `xor`.
The four bits of the three corners are combined with `and`; if anything is left, the whole triangle is outside one side and is
dropped. Port: `web/js/render/project.js`.

## 7. One over square root from 128 bytes (0x15ac3e)

A point light needs 1/distance for each vertex, i.e. 1/sqrt of the squared distance. The start is a guess built from the float's bits:

```
15ac3e: mov    ebp,dword [0x196c90]              ; d2, the squared distance (bits)
15ac44: mov    ecx,0xbe000000
15ac49: shr    ebp,0x11
15ac4c: mov    edx,dword [0x196c90]
15ac52: and    ebp,0x7f                          ; 7 bits: lowest exponent bit, 6 of mantissa
15ac55: and    edx,0x7f800000                    ; the exponent
15ac5b: xor    ebx,ebx
15ac5d: sub    ecx,edx
15ac5f: shr    ecx,1                             ; minus half of it: the exponent of 1/sqrt
15ac61: mov    bl,byte [ebp+0x195a0c]            ; 8 bits of mantissa from the table
15ac67: shl    ebx,0xf
15ac6a: and    ecx,0x7f800000
15ac70: or     ecx,ebx                           ; exponent and mantissa together
15ac72: pop    edx
15ac73: mov    dword [0x196c90],ecx              ; f, the guess
15ac79: nop
15ac7a: fld    dword [0x196c90]
15ac80: fld    st(0)
15ac82: fmul   st,st(0)                          ; f * f
15ac84: fxch   st(1)
15ac86: fmul   dword [0x196c80]                  ; f * 0.5
15ac8c: fxch   st(1)
15ac8e: fmulp  st(2),st                          ; d2 * f * f
15ac90: fxch   st(1)
15ac92: fsubr  dword [0x196c84]                  ; 3 - d2 * f * f
15ac98: fmulp  st(1),st
15ac9a: fmulp  st(1),st                          ; f/2 * (3 - d2*f*f)
```

Halving an exponent goes wrong when it is odd. The table index therefore includes the exponent's lowest bit: 64 entries serve even
exponents and 64 odd ones. One Newton step then improves the guess. We computed the error with the port's copy of the table over the
range 1 to 4, which covers both halves: at most 0.79 % for the guess and 0.0094 % after the step.

The table is not in the file. The program fills it at start-up (0x11a37c) and sets one entry by hand: byte 0x40, for the value 1.0, where the result does
not fit in 8 bits, becomes 0xff (0x11a3d4). Only materials lit per vertex use this, and in this demo that is scene8 of the second part. Port: `web/js/render/objshade.js`.

## 8. Fading between two pictures in one pass (0x115958, 0x1159c0)

This routine mixes a 16-bit picture A and a 24-bit picture B into the screen page. It makes the depth-of-field pictures, the fades to black, the
tattoo and the end screens. There is no multiplication in it: two tables of 256 x 256 bytes, built once, hold `v * level / 256` and
`v * (256 - level) / 256`.

A short setup writes the addresses of the pictures and the tables into 16 places of the routine:

```
115959: mov    dword [0x1159f5],edx              ; picture B: red
11595f: mov    dword [0x115a66],edx
115965: inc    edx
115966: mov    dword [0x115a39],edx              ; B + 1: green
11596c: inc    edx
11596d: mov    dword [0x115a07],edx              ; B + 2: blue
115973: mov    dword [0x115a82],edx
...
11599a: mov    dword [0x115a1c],ebx              ; table for A
1159a0: mov    dword [0x115a53],ebx
1159a6: mov    dword [0x115a23],ebx
1159ac: mov    dword [0x115a0e],ecx              ; table for B
1159b2: mov    dword [0x115a49],ecx
1159b8: mov    dword [0x115a15],ecx
```

The loop itself, for one pixel (0x33d13 and its neighbours are the patched addresses, `edi` = level * 256 picks the row of the tables):

```
115a0b: mov    cl,byte [ecx+edi+0x33d13]         ; blue of B, faded
115a12: mov    dl,byte [edx+edi+0x33d13]         ; red of B, faded
115a19: add    cl,byte [eax+edi+0x33d13]         ; + blue of A, faded
115a20: add    dl,byte [ebx+edi+0x33d13]         ; + red of A, faded
115a27: mov    bx,word [ebp*2+0x33d13]           ; pixel of A
115a2f: mov    ch,dl                             ; red goes to bits 8-15
115a31: and    ebx,0x7e0                         ; green of A
115a37: mov    dl,byte [esi+0x33d14]             ; green of B
115a3d: shr    ebx,0x3
115a40: and    ch,0xf8                           ; red to its 5 bits
115a43: shr    cl,0x3                            ; blue to its 5 bits
115a46: mov    al,byte [edx+edi+0x33d13]         ; green of B, faded
115a4d: add    esi,0x3
115a50: add    al,byte [ebx+edi+0x33d13]         ; + green of A, faded
115a57: shr    al,0x2
115a5a: mov    bl,byte [ebp*2+0x33d16]           ; the next pixel's red, already now
115a61: shl    eax,0x5                           ; green to its place
115a64: mov    dl,byte [esi+0x33d13]
115a6a: or     ecx,eax
115a6c: and    bl,0xf8
115a6f: mov    word [ebp*2+0x22fdc],cx           ; pixel written
```

The two faded values of a channel can be added as bytes, since `v * level / 256 + w * (256 - level) / 256` never exceeds 255. Red is kept in `ch` and blue
in `cl`, and those are close to their places in a 16-bit pixel. The loads for the next pixel are mixed in between, most likely to keep both
pipelines of a Pentium busy (our reading).

A sister routine (0x132e82) does the same for the three credit pictures of the opening and skips pixels whose green byte is 0xc1. That is the mask: at load
time every pure green pixel gets that value. Port: `web/js/render/pageblend.js`, `web/js/render/fadeTables.js`, `web/js/render/colour.js`.

## 9. Adding two 16-bit colours with saturation (0x129a08)

The light flares are added to the picture, and a channel that overflows must stop at its maximum. The three channels sit in one 16-bit word, so an
overflow runs into the neighbour. This loop adds first and repairs afterwards:

```
129a08: mov    bx,word [edi]                     ; a = pixel on the page
129a0b: mov    al,byte [ecx+0x1869f]             ; flare texel (address patched)
129a11: mov    ax,word [eax*2+0x1869f]           ; b = its colour, from the light's own table
129a19: mov    edx,ebx
129a1b: xor    edx,eax                           ; a xor b
129a1d: nop
129a1e: add    bx,ax                             ; all three channels at once
129a21: nop
129a22: sbb    eax,eax                           ; red overflowed? all ones
129a24: xor    edx,ebx                           ; bits where a carry came in
129a26: and    edx,0x820                         ; carries out of blue and green
129a2c: and    eax,0xf800                        ; red to maximum
129a31: shr    edx,0x5
129a34: add    esi,0xbc614e                      ; next flare texel, as in section 1
129a3a: adc    cl,0xc
129a3d: or     ebx,eax                           ; red at its maximum
129a3f: or     bx,word [edx*2+0x195df0]          ; blue and green at theirs
129a47: xor    eax,eax
129a49: mov    word [edi],bx
```

In a sum without carries each bit is `a xor b`. So `sum xor a xor b` shows exactly the bits that received a carry. Bit 5 set means blue has overflowed, bit
11 means green has; `and 0x820` picks those two. Shifted right by 5 they are bits 0 and 6, an index into a small table at 0x195df0:

| index | value | meaning |
|---|---|---|
| 0x00 | 0x0000 | nothing |
| 0x01 | 0x001f | blue full |
| 0x40 | 0x07e0 | green full |
| 0x41 | 0x07ff | both |

Red's overflow leaves the word, so it is the ordinary carry flag. The carry that blue leaves in green (or green in red) stays: the neighbour may be one step
too bright. The same code draws the 3x3 dots of the particles (0x129a98). Port: `web/js/render/flare.js`, `web/js/render/billboard.js`.

## 10. Particles: cheap random numbers, cheap removal (0x1165d0, 0x116a1e, 0x116674)

A random number is a walk through a table of 1024 floats in steps of 7:

```
1165d0: push   eax
1165d1: mov    eax,[0x19599c]
1165d6: add    eax,0x7
1165d9: and    eax,0x3ff
1165de: fld    dword [eax*4+0x19499c]            ; the result, on the FPU stack
1165e5: mov    [0x19599c],eax
1165ea: pop    eax
1165eb: ret
```

7 and 1024 have no common factor, so all 1024 entries come up before the sequence repeats.

A particle whose life has run out is replaced by the last one in the array:

```
116a1e: mov    esi,dword [ebx+0x88]              ; count
116a24: dec    esi
116a25: mov    dword [ebx+0x88],esi              ; one less
116a2b: imul   eax,esi,0x1c                      ; 28 bytes per particle
116a2e: mov    esi,dword [ebx+0x8c]
116a34: mov    ecx,0x1c
116a39: add    esi,eax                           ; the last particle
116a3b: push   edi
116a3c: mov    eax,ecx
116a3e: shr    ecx,0x2
116a41: repnz  movs dword [edi],dword [esi]      ; copied over the dead one
```

The loop then looks at the same slot again, since the particle that moved in has not been handled yet. Order does not matter for dots that are drawn one by
one, so there is no list of free slots and never a gap.

The code that creates particles has a second random generator, the usual one from the C library. It is there to disturb the table walk after each new particle:

```
1167ab: call   0x1297d2                          ; seed * 0x41c64e6d + 0x3039
1167b0: mov    ebx,dword [0x19599c]              ; table index
1167b6: and    eax,0x400
1167bb: add    edx,0x1c
1167be: xor    ebx,eax                           ; flip bit 10 at random
```

It does nothing. The next use of the index is `add ebx,7` / `and ebx,0x3ff` (0x1166c8), and the mask removes bit 10 again. This is our reading of the code; the
mask was probably meant to be another one. Port: `web/js/render/particles.js`.

## 11. The zoom trail (0x118d17)

In the eye people scene each picture is mixed half and half with the one before, slightly enlarged. This is compiled C, not hand-written, but the method
is good: the enlargement is a table made once (0x117818) with, for each of the 64,000 pixels, the number of the pixel to fetch.

```
118d19: mov    edx,dword [0x1c2bb0]              ; the zoom table
118d1f: xor    edi,edi
118d21: mov    di,word [edx+eax]                 ; which pixel to fetch
118d25: mov    edx,dword [0x1a13e8]
118d2b: mov    ebx,dword [edx+0x4]
118d2e: mov    bx,word [ebx+eax]                 ; the new picture
118d32: and    ebx,0xf7df                        ; lowest bit of red and of green cleared
118d38: mov    ecx,ebx
118d3a: lea    ebx,[edi*2+0x0]
118d41: mov    edi,dword [0x1c2bac]              ; the picture before
118d47: and    ecx,0xffff
118d4d: mov    bx,word [edi+ebx]                 ; the page's pixel there
118d51: sar    ecx,1                             ; half of the new picture
118d53: and    ebx,0xf7df
118d59: and    ebx,0xffff
118d5f: sar    ebx,1                             ; half of the old one
118d61: add    eax,0x2
118d64: add    ecx,ebx                           ; mixed
```

Clearing one bit in red and one in green (0xf7df) lets all three channels be halved with a single shift, because no bit falls into the neighbour. The result is
shown and kept as the "picture before" of the next frame. So everything on the screen drifts outwards and loses half its light each time.

The table is `trunc((x - 160) * 0.9 + 160)` and the same for y around 100: each pixel fetches from a point 10 % closer to the centre. Port:
`web/js/render/pageblend.js`.

## 12. A key search without a count (0x12f90c)

Movements are stored as keys, each with a time. The loader puts a copy of the first key in front and two keys with the times 65534 and 65535 behind. The
search starts where the last frame's search ended:

```
12f92d: fld    dword [ecx]                       ; time of the key at the cursor
12f92f: mov    ebx,ecx
12f931: fcomp  dword [esp+0x18]                  ; later than now?
12f935: fnstsw ax
12f937: sahf
12f938: jbe    0x12f94e
12f93a: fld    dword [esp+0x18]
12f93e: fld    dword [ebx-0x34]                  ; the key before
12f941: sub    ebx,0x34
12f944: dec    edx                               ; cursor - 1
12f945: fcomp  st(1)
12f947: fnstsw ax
12f949: sahf
12f94a: ja     0x12f93e                          ; still later: go on
...
12f968: fld    dword [ebx]
12f96a: fcomp  dword [esp+0x18]
12f96e: fnstsw ax
12f970: sahf
12f971: jae    0x12f987                          ; key not before now: done
12f973: fld    dword [ecx]                       ; the next key
12f975: fcomp  dword [esp+0x18]
12f979: fnstsw ax
12f97b: sahf
12f97c: jae    0x12f987                          ; not before now: done
12f97e: add    ecx,0x34
12f981: inc    edx                               ; cursor + 1
12f982: add    ebx,0x34
12f985: jmp    0x12f968
```

Neither loop checks for the end of the array; the extra keys stop both. As long as time moves by less than a key per frame, a search costs two or
three comparisons. The routine does not even know how many keys there are, and that has a side effect: a track with a single key is still
interpolated towards the end marker. The port has to do that as well (`keySearch` in `web/js/render/anim.js`). The result, how far time is between two keys, stays on the FPU
stack; the new cursor goes out through a global variable (0x1c3c98).

## 13. One set of weights for x, y and z (0x1309b3)

The position between two keys is a Hermite curve: two positions and two tangents, each with a weight that depends only on t. The weights are therefore computed once:

```
1309b3: fld    st(0)                             ; t
1309b5: fmul   st,st(1)                          ; t^2
1309b7: mov    edx,dword [0x1c3c98]
1309bd: fld    st(0)
1309bf: fmul   st,st(2)                          ; t^3
1309c1: mov    dword [ecx+0xd0],edx
1309c7: lea    esi,[edx+0x1]
1309ca: fld    dword [0x191074]                  ; 2
1309d0: fld    st(2)
1309d2: fmul   st,st(1)                          ; 2t^2
1309d4: lea    eax,[esi*4+0x0]
1309db: fld    st(2)
1309dd: fmulp  st(2),st                          ; 2t^3
1309df: sub    eax,esi
1309e1: fld    st(2)
1309e3: fmul   dword [0x19107c]                  ; -2t^3
1309e9: shl    eax,0x2
1309ec: fld    st(4)
1309ee: fmul   dword [0x191078]                  ; 3t^2
...
130a10: fst    dword [esp+0xd0]                  ; weight of the next key's position: stored, and kept
130a17: fmul   dword [esi+0x4]
...
130a3c: fstp   dword [esp+0xcc]                  ; weight of this key's position: stored only
130a43: add    eax,ebx
130a45: fld    dword [esp+0xcc]                  ; ... and loaded again
130a4c: fmul   dword [eax+0x4]
...
130a57: fst    dword [esp+0xd4]                  ; weight of this key's tangent: stored, and kept
130a5e: fmul   dword [eax+0x1c]
```

At t = 0.048 the four weights were read from the running program: 0.99331, 0.00669, 0.0435 and -0.00219. They are the textbook ones, `1 - 3t^2 + 2t^3`, `3t^2 - 2t^3`,
`t - 2t^2 + t^3` and `t^3 - t^2`. The integer instructions in between compute the addresses of the two keys while the FPU works.

There is a trap for anyone who wants the same result to the last bit. `fst` stores a float and *keeps* the more precise value in the register;
`fstp` removes it. So x is computed with three precise weights and one rounded one, y and z with four rounded ones. The port repeats this,
coordinate by coordinate (`web/js/render/objectinst.js`; 45 of 45 captured positions are equal in all bits). The code is
compiled C, so this was hardly intended.

## 14. The matrix that already holds the position (0x130b31)

An object's 4x4 matrix is at +0x168 in its record, and its position at +0x198. That is not a coincidence: +0x198 **is** the last row of the
matrix. When the curve of the last section stores x, y and z, the matrix is complete and nothing has to be copied.

Then an object can hang on another one, like a hand on an arm. The parent is a slot in a table, with a function and a matrix:

```
130b31: mov    eax,dword [ecx+0x1bc]             ; the parent's number (upper 16 bits)
130b37: sar    eax,0x10
130b3a: cmp    eax,0xffffffff                    ; none?
130b3d: je     0x130b6a
130b3f: imul   edx,eax,0x4d                      ; 77 bytes per slot
130b42: mov    ebx,dword [0x1a145c]
130b48: mov    eax,dword [edx+ebx+0x45]          ; the parent's record
130b4c: push   dword [esp+0xf8]                  ; the time
130b53: call   dword [edx+ebx+0x49]              ; "update yourself for this time"
130b57: mov    eax,[0x1a145c]                    ; the table, read again
130b5c: add    eax,edx
130b5e: mov    ebx,edi
130b60: add    eax,0x5                           ; the parent's matrix
130b63: mov    edx,edi
130b65: call   0x133b2c                          ; own matrix = own * parent's
```

A child does not rely on its parent having been handled before it: it calls the parent. The parent returns at once if it has already been computed for this
time (a stamp in its record), and otherwise calls *its* parent first. So a hierarchy needs neither a sorted list nor a tree walk, and nothing is computed twice.

Right after it, the order of two products matters:

```
130b6a: lea    edi,[ecx+0xe8]
130b70: lea    edx,[ecx+0x44]
130b73: lea    esi,[ecx+0x168]
130b79: mov    ebx,edi
130b7b: mov    eax,esi
130b7d: call   0x133b2c                          ; world matrix = placement * matrix (without scale)
130b82: lea    edx,[esp+0x40]
130b86: mov    ebx,esi
130b88: mov    eax,esi
130b8a: call   0x133b2c                          ; matrix = scale * matrix
```

The world matrix is taken *before* the scale is multiplied in. An early version of the port had it the other way round, and all seven records captured until then
agreed, because their scale was 1. Port: `web/js/render/objectinst.js`, `web/js/render/meshanim.js`; 45 of 45 captured records are equal in all 48 matrix values.

## Left out, or never used

- **Texture sizes that shrink with distance** are in the affine setup (0x1457e5) but no material of the demo has smaller copies.
- **Vertex morphing** (0x12fbb8) is in the engine, and no scene uses it. The "tattoo morph" is a cross-fade of two textures (section 8).
- The XM player and the archive's decoders were not looked at for this page.

How the effects look and work is in [WRITEUP-effects.md](WRITEUP-effects.md); the log of the work is [re/NOTES.md](re/NOTES.md).
