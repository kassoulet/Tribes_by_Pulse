// tribesfi -- the x87 arithmetic of the per-frame maths: 53-bit precision, round to nearest (control word 0x127f, logged at
// every rasteriser entry by re/part2tri.py), which is what a JS number does.  So these are plain operations; the names keep
// the original's operation order visible where it matters (each fadd/fsub/fmul/fdiv rounds once, and only a store to memory
// narrows to float32).  An earlier version rounded to 64 bits, from the wrong assumption that the demo ran at 0x037f.
export const from = (v) => v;
export const toF32 = Math.fround;
export const toF64 = from;
export const add = (x, y) => x + y;
export const sub = (x, y) => x - y;
export const mul = (x, y) => x * y;
export const div = (x, y) => x / y;
export const neg = (x) => -x;
