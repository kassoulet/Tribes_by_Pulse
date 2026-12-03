// Runtime for the statically recompiled original code (sqr338.gen.mjs): flat memory + x87 stack. Adapted from ../_done/plastikx/web/js/x86rt.mjs. The guest x87 runs with 24-bit precision control: add/sub/mul/div/sqrt results are rounded to float32 (F). Memory = low 128 MB of the guest (re/snap2flat.py).
const MEM=0x14000000; export const buf=new ArrayBuffer(MEM), m8=new Uint8Array(buf), dv=new DataView(buf);
export const rd8=a=>m8[a],rd16=a=>dv.getUint16(a,true),rd32=a=>dv.getInt32(a,true),wr8=process.env.WATCH8?(a,v)=>{const w=parseInt(process.env.WATCH8,16);if(a===w)console.log('WR8',a.toString(16),v,new Error().stack.split('\n').slice(2,6).map(x=>x.trim().slice(3,30)).join(' | '));m8[a]=v;}:(a,v)=>{m8[a]=v;},wr16=process.env.WATCH?(a,v)=>{const w=parseInt(process.env.WATCH,16);if(a<=w&&w<a+2)console.log('WR16',a.toString(16),v.toString(16),new Error().stack.split('\n').slice(2,5).join('|'));dv.setUint16(a,v,true);}:(a,v)=>dv.setUint16(a,v,true),wr32=process.env.WATCH?(a,v)=>{const w=parseInt(process.env.WATCH,16);if(a<=w&&w<a+4)console.log('WR32',a.toString(16),(v>>>0).toString(16),new Error().stack.split('\n').slice(2,5).map(x=>x.trim().slice(0,40)).join(' | '));dv.setInt32(a,v,true);}:(a,v)=>dv.setInt32(a,v,true);
export const rdf32=a=>dv.getFloat32(a,true),rdf64=a=>dv.getFloat64(a,true),wrf32=(a,v)=>{if(process.env.WATCH){const w=parseInt(process.env.WATCH,16);if(a<=w&&w<a+4)console.log('WRF32',a.toString(16),v,new Error().stack.split('\n').slice(2,6).map(x=>x.trim().slice(3,30)).join(' | '));}if(v!==v&&globalThis.NANTRAP)throw new Error('NaN store32 at 0x'+a.toString(16));dv.setFloat32(a,v,true);},wrf64=(a,v)=>dv.setFloat64(a,v,true);
export const f=new Float64Array(16), S={sp:8,fsw:0,cw:0x37f,pos:()=>0,present:()=>{},blk:()=>{}};
export const FI=[null,null,null,null,null,null,null,null];   // exact int64 behind a fild qword (a double keeps 53 bits, st(i) keeps 64: the fild/fistp qword copy loops at 0x1151ea)
export const fild64=a=>{const lo=dv.getUint32(a,true),hi=dv.getInt32(a+4,true),v=hi*4294967296+lo;fpush(v);FI[S.sp&7]=[v,hi,lo];};
export const fistp64=a=>{const q=FI[S.sp&7];if(q&&q[0]===f[S.sp&7]){dv.setUint32(a,q[2],true);dv.setInt32(a+4,q[1],true);}else wrf64i(a,f[S.sp&7]);S.sp++;};
export const fpush=v=>{f[--S.sp&7]=v;}, fxch=i=>{const t=f[(S.sp)&7];f[(S.sp)&7]=f[(S.sp+i)&7];f[(S.sp+i)&7]=t;const u=FI[(S.sp)&7];FI[(S.sp)&7]=FI[(S.sp+i)&7];FI[(S.sp+i)&7]=u;}, sx16=v=>v<<16>>16;
export const rint=v=>{switch((S.cw>>10)&3){case 1:return Math.floor(v);case 2:return Math.ceil(v);case 3:return Math.trunc(v);}const r=Math.round(v);return (Math.abs(v-Math.trunc(v))===0.5&&(r&1))?r-1:r;};   // rounds per control word RC (default nearest even)
export const fist=v=>{if(!(Math.abs(v)<2147483648))return -2147483648;return rint(v)|0;};
import * as CR from './crmath.mjs'; export const csin=CR.sin,ccos=CR.cos,ctan=CR.tan;
const F=Math.fround;
const _d=new Float64Array(1),_u=new Uint32Array(_d.buffer);
// 24-bit precision control: round a*b / a+b once to float32.  F(a*b) rounds twice (53 then 24 bits), which is wrong when the double result lands exactly on a float32 tie
// and an operand is not itself a float32 (fld qword, native results); an error term of the exact operation settles the tie.
const tie=p=>{_d[0]=p;return (_u[0]&0x1fffffff)===0x10000000;};
const nudge=(p,up)=>{_d[0]=p;_u[0]+=up?1:-1;return F(_d[0]);};
export let P53=false; export const setPC53=b=>{P53=b;};   // PC=53 (CW 0x127f, the demo's real control word): results stay doubles, rounded to float32 only by the stores
const mulr=(a,b)=>{if(P53)return a*b;const p=a*b,r=F(p);if(F(a)===a&&F(b)===b||!tie(p))return r;
 let c=134217729*a,ah=c-(c-a),al=a-ah;c=134217729*b;const bh=c-(c-b),bl=b-bh;const e=((ah*bh-p)+ah*bl+al*bh)+al*bl;
 return e===0?r:nudge(p,(e>0)===(p>0));};
const divr=(a,b)=>{if(P53)return a/b;const p=a/b,r=F(p);if(F(a)===a&&F(b)===b||!tie(p))return r;
 let c=134217729*p,ph=c-(c-p),pl=p-ph;c=134217729*b;const bh=c-(c-b),bl=b-bh;const m=((ph*bh-p*b)+ph*bl+pl*bh)+pl*bl;   // p*b = fl(p*b)+m exactly
 const e=(a-p*b)-m;return e===0?r:nudge(p,(e>0)===(b>0)===(p>0));};   // e = a-p*b: true quotient is above p when e has the sign of b
const addr=(a,b)=>{if(P53)return a+b;const p=a+b,r=F(p);if(F(a)===a&&F(b)===b||!tie(p))return r;
 const bb=p-a,e=(a-(p-bb))+(b-bb);return e===0?r:nudge(p,(e>0)===(p>0));};

export const fp_add=v=>{f[(S.sp)&7]=addr(f[(S.sp)&7],v);},fp_mul=v=>{f[(S.sp)&7]=mulr(f[(S.sp)&7],v);},fp_sub=v=>{f[(S.sp)&7]=addr(f[(S.sp)&7],-v);},fp_subr=v=>{f[(S.sp)&7]=addr(v,-f[(S.sp)&7]);},fp_div=v=>{f[(S.sp)&7]=divr(f[(S.sp)&7],v);},fp_div_raw=v=>{f[(S.sp)&7]=f[(S.sp)&7]/v;},fp_divr=v=>{f[(S.sp)&7]=divr(v,f[(S.sp)&7]);};
export const fp_add_st=i=>{f[(S.sp)&7]=addr(f[(S.sp)&7],f[(S.sp+i)&7]);},fp_mul_st=i=>{f[(S.sp)&7]=mulr(f[(S.sp)&7],f[(S.sp+i)&7]);},fp_sub_st=i=>{f[(S.sp)&7]=addr(f[(S.sp)&7],-f[(S.sp+i)&7]);},fp_subr_st=i=>{f[(S.sp)&7]=addr(f[(S.sp+i)&7],-f[(S.sp)&7]);},fp_div_st=i=>{f[(S.sp)&7]=divr(f[(S.sp)&7],f[(S.sp+i)&7]);},fp_divr_st=i=>{f[(S.sp)&7]=divr(f[(S.sp+i)&7],f[(S.sp)&7]);};
export const fp_add_to=i=>{f[(S.sp+i)&7]=addr(f[(S.sp+i)&7],f[(S.sp)&7]);},fp_mul_to=i=>{f[(S.sp+i)&7]=mulr(f[(S.sp+i)&7],f[(S.sp)&7]);},fp_sub_to=i=>{f[(S.sp+i)&7]=addr(f[(S.sp+i)&7],-f[(S.sp)&7]);},fp_subr_to=i=>{f[(S.sp+i)&7]=addr(f[(S.sp)&7],-f[(S.sp+i)&7]);},fp_div_to=i=>{f[(S.sp+i)&7]=divr(f[(S.sp+i)&7],f[(S.sp)&7]);},fp_divr_to=i=>{f[(S.sp+i)&7]=divr(f[(S.sp)&7],f[(S.sp+i)&7]);};
const cmp=(a,b)=>{S.fsw=a!==a||b!==b?0x4500:a>b?0:a<b?0x100:0x4000;};
export const fp_com=v=>cmp(f[(S.sp)&7],v), fp_com_st=i=>cmp(f[(S.sp)&7],f[(S.sp+i)&7]);
export const n_fpatan=()=>{fxch(1);const x=f[(S.sp)&7],y=f[(S.sp+1)&7];f[(S.sp+1)&7]=CR.atan2(y,x);S.sp++;};
export const n_pos=()=>S.pos(), n_present=()=>S.present();
// hooks the driver fills in: out(port,val) VGA ports, n_poll() frame poll 0x1ca79, n_open/n_read file loader, present(buf), memset, ext(addr) = call into code that was not recompiled
export const H={out(){},n_poll(){throw new Error('n_poll')},n_open(){throw new Error('n_open')},slurp(){throw new Error('slurp')},n_read(){},present(){},};
export const out=(p,v)=>H.out(p,v),n_poll=()=>H.n_poll(),n_open=a=>H.n_open(a),slurp=a=>H.slurp(a),n_read=(h,d,n)=>H.n_read(h,d,n),present=(b,e)=>H.present(b,e),memset=(a,v,n)=>m8.fill(v,a,a+n),ext=a=>{throw new Error('call to non-recompiled code 0x'+a.toString(16));};

export const wrf64i=(a,v)=>{let r=Math.round(v);if(Math.abs(v-Math.trunc(v))===0.5&&(r&1))r-=1;const lo=((r%4294967296)+4294967296)%4294967296;dv.setUint32(a,lo,true);dv.setInt32(a+4,Math.floor(r/4294967296),true);};   // fistp qword, round to nearest even
// libc/engine natives for the second scene (29a81): bump allocator (free is a no-op), memcpy, port input, indirect calls (unused)
let brk=0x6000000; export const MS={q:null,i:0};   // MS.q = [[size,addr]...]: replay the guest's own malloc results (guest-heap-layout-dependent reads past a buffer then see the same bytes as the original)
export const malloc=n=>{if(MS.q){let j=MS.i;while(j<MS.q.length&&MS.q[j][0]!==(n>>>0))j++;if(j<MS.q.length){MS.i=j+1;const a=MS.q[j][1];if(MS.q[j][2]){wr32(a-4,MS.q[j][2]);if(MS.q[j][3])wr32(a-4+(MS.q[j][2]&~1),MS.q[j][3]);}if(MS.q[j][4]){const t=atob(MS.q[j][4]);m8.fill(0,a,a+n);for(let i=0;i<t.length;i++)m8[a+i]=t.charCodeAt(i);}return a;}}const p=brk;brk+=((n+15)&~15)+64;return p;}, memcpy=(d,s,n)=>{m8.copyWithin(d,s,s+n);return d;}, inp=p=>H.inp?H.inp(p):0, ind=a=>H.ind(a);
// transcendental natives (the guest ran under QEMU/Unicorn: its x87 sin/exp are the host libm's double functions)
export const cos=x=>CR.cos(x);
export const sin=x=>{let r=CR.sin(x);if(H.tlog)H.tlog('s',x,r);return r;}, exp=x=>{   // 0x3c4c2 = fmul log2e; frndint; fsub; f2xm1; fld1; fadd; fscale at 24-bit precision: the product and the +1 round to float32
  if(x<=-709.7827128933839)return 0; const t=F(x*Math.LOG2E); let n=Math.round(t); if(Math.abs(t-Math.trunc(t))===0.5&&(n&1))n-=1;
  const r=F(Math.pow(2,F(t-n))-1+1)*Math.pow(2,n); if(H.tlog)H.tlog('e',x,r); return r;}, ln=x=>(Math.log(x)/Math.log(2))*Math.LN2;   // ln: fyl2x as Unicorn does it (host double log(x)/log(2)*ln2)
// 0x3c354 = pow(st0=x, st1=y) of the Watcom runtime: integer y with 1<=|y|<2^240 uses square-and-multiply with every fmul rounded to float32 (24-bit precision control); otherwise exp(F(ln2*y) * log2|x|)
export const pow=(x,y)=>{
  if(x===0)return 0;
  if(Number.isInteger(y)&&Math.abs(y)>=1&&Math.abs(y)<2**240){
    let k=Math.abs(y),a=x; while(!(k&1)&&k>1){a=F(a*a);k=Math.floor(k/2);}   // squarings while the low bit is 0
    k=Math.floor(k/2); let c=a, r=a; while(k){c=F(c*c); if(k&1)r=F(r*c); k=Math.floor(k/2);}
    return y<0?F(1/r):r;
  }
  return exp((Math.log(Math.abs(x))/Math.log(2))*F(Math.LN2*y));
};
export const n_atan2=()=>{const a=f[(S.sp)&7],b=f[(S.sp+1)&7];S.sp++;f[(S.sp)&7]=CR.atan2(a,b);};   // fxch st1; fpatan
const FS=[]; export const fsave=()=>{FS.push([S.sp,Array.from(f)]);S.sp=8;}, frstor=()=>{const [sp,a]=FS.pop();S.sp=sp;f.set(a);};

// 80-bit extended <-> double (precision beyond 53 bits is lost: ponytail, only the C runtime's tbyte spills and constants use it)
export const rdf80=a=>{const lo=dv.getUint32(a,true),hi=dv.getUint32(a+4,true),se=dv.getUint16(a+8,true),e=se&0x7fff,sg=se&0x8000?-1:1;if(e===0&&hi===0&&lo===0)return sg*0;if(e===0x7fff)return (hi&0x7fffffff)||lo?NaN:sg*Infinity;return sg*(hi*4294967296+lo)*Math.pow(2,e-16383-63);};
export const wrf80=(a,v)=>{if(v===0){dv.setUint32(a,0,true);dv.setUint32(a+4,0,true);dv.setUint16(a+8,Object.is(v,-0)?0x8000:0,true);return;}const sg=v<0?0x8000:0;v=Math.abs(v);if(!isFinite(v)){dv.setUint32(a,0,true);dv.setUint32(a+4,0x80000000,true);dv.setUint16(a+8,sg|0x7fff,true);return;}let e=Math.floor(Math.log2(v));if(Math.pow(2,e)>v)e--;if(Math.pow(2,e+1)<=v)e++;const m=v*Math.pow(2,63-e);dv.setUint32(a+4,Math.floor(m/4294967296),true);dv.setUint32(a,m%4294967296,true);dv.setUint16(a+8,sg|(e+16383),true);};
export const fxam=()=>{const v=f[(S.sp)&7];let c=v!==v?0x100:!isFinite(v)?0x500:v===0?0x4000:0x400;if(v<0||Object.is(v,-0))c|=0x200;S.fsw=c;};
export const fprem=()=>{const a=f[(S.sp)&7],b=f[(S.sp+1)&7];f[(S.sp)&7]=a-Math.trunc(a/b)*b;S.fsw&=~0x400;};
export const fyl2x=()=>{const x=f[(S.sp)&7],y=f[(S.sp+1)&7];f[(S.sp+1)&7]=y*Math.log2(x);S.sp++;};
export const fpatan=()=>{f[(S.sp+1)&7]=CR.atan2(f[(S.sp+1)&7],f[(S.sp)&7]);S.sp++;};
export const fscale=()=>{f[(S.sp)&7]=f[(S.sp)&7]*Math.pow(2,Math.trunc(f[(S.sp+1)&7]));};
// debug: first 6 hits per pc of regs + x87 stack + 4 dwords at 0x19633c (compare with re/rc/vtrace.py)
export const VL=[]; const vc={}; export const vlog=(pc,eax,ecx,edx,ebx,esp,ebp,esi,edi)=>{if((vc[pc]|=0)>=6)return;vc[pc]++;VL.push({pc,regs:{EAX:eax>>>0,ECX:ecx>>>0,EDX:edx>>>0,EBX:ebx>>>0,ESP:esp>>>0,EBP:ebp>>>0,ESI:esi>>>0,EDI:edi>>>0},fp:Array.from(f.slice(S.sp,S.sp+8)),p:[rd32(0x14527a)>>>0,rd32(0x14530c)>>>0,rd32(0x145368)>>>0,rd32(0x145ebb)>>>0,rd32(0x145ec1)>>>0],m:[rd32(0x19633c)>>>0,rd32(0x196340)>>>0,rd32(0x196344)>>>0,rd32(0x196348)>>>0]});};
export const SPL=[]; export const vlog2=(pc,edx,ebx)=>{SPL.push(S.sp);};

// exact timer-tick placement: TKQ=[[eip,nth],...] in order; the ISR fires before the nth (0-based) execution of eip
export const TKQ=[]; let ti=0; const TC={};
let TKFL=+(process.env.TKFLIP||0),TKST=process.env.TKSTACK?+process.env.TKSTACK:-1;const TKW=process.env.TKWATCH,TKFR=+(process.env.TKFROM||0);let TW=0,TWH={};export const tk=(a,eax,ecx,edx,ebx,esp,ebp,esi,edi)=>{if(TKW&&ti>=+TKW){TWH[a]=(TWH[a]|0)+1;if(++TW%2e7===0){console.log('WD ti',ti,'esp',esp.toString(16),Object.entries(TWH).sort((x,y)=>y[1]-x[1]).slice(0,6).map(([k,v])=>(+k).toString(16)+':'+v).join(' '));}if(TW>(+process.env.TKWMAX||3e8)){console.log('WATCHDOG ti',ti,Object.entries(TWH).sort((x,y)=>y[1]-x[1]).slice(0,8).map(([k,v])=>(+k).toString(16)+':'+v).join(' '));throw new Error('watchdog');}}const q=TKQ[ti];if(q&&q[0]===a&&(q.length<10||q[9]===FK.k)&&q[2]===ecx&&q[3]===edx&&q[4]===ebx&&q[5]===esp&&q[6]===ebp&&q[7]===esi&&q[8]===edi){TKA.a=a;if(TKFL&&q.length>9&&q[9]!==FK.k&&TKFL--)console.log('TKFLIP tick',ti,'fired in JS frame',FK.k,'emulator frame',q[9],q.map(x=>(x>>>0).toString(16)).join(' '));ti++;return true;}if(q&&q[0]===a&&TKST===ti){TKST=-1;console.log('TKSTACK',ti,new Error().stack.split('\n').slice(2,14).map(x=>x.trim().split(' ')[1]).join(' < '));}if(q&&q[0]===a&&globalThis.TKDBG&&ti>=TKFR)console.log('tk miss',ti,[a,eax,ecx,edx,ebx,esp,ebp,esi,edi].map(x=>(x>>>0).toString(16)).join(' '),'want',q.map(x=>x.toString(16)).join(' '));return false;};   // q=[eip,eax..edi] (tkpos.py), unsigned
// ticks that fell inside a native (the flip memcpy, the sqrt stub): consume the queued ticks whose eip is in [lo,hi), at most `max` per native call and only while ok(q) holds.
// One native call executes far fewer instructions than one tick period (50e6/140 = 357k; a 128000-byte copy is ~80k), so it holds at most one tick: draining every consecutive
// in-range tick (the old rule) swallowed the ticks of many later flips at once when a scene flipped several times per tick (K=1020 flips 1397..1563, ~0.3 ticks/flip).
export const tkDrain=(lo,hi,max=1,ok=null)=>{let n=0;for(;n<max&&TKQ[ti]&&TKQ[ti][0]>=lo&&TKQ[ti][0]<hi&&(!ok||ok(TKQ[ti]));ti++){TKA.a=TKQ[ti][0];n++;}return n;};
export const TKA={a:0};   // eip of the tick being fired (the ISR frame stores it below esp, as the CPU does)
// debug: LG = log of [pc, st0, st1] at hooked pcs (VTP="@@pc=R.lg(0xpc);")
export const LG=[]; export const lg=pc=>{LG.push([pc,f[(S.sp)&7],f[(S.sp+1)&7]]);};
export const tki=()=>ti;
// debug: LW = [frame, pc, regs..., mem words] at hooked pcs (VTP="@@pc=R.lw(0xpc,eax,ecx,edx,ebx,esi,edi,ebp);"); env LWFRAME limits to one frame
export const LW=[]; export const FK={k:0}; const LWA=[0x1963f4,0x1963fc,0x196440,0x196448,0x196438,0x1963cc,0x1963c4,0x19640c,0x1963e8,0x196454,0x196458,0x19645c,0x196460];
export const lw=(pc,...r)=>{if(process.env.LWFRAME&&FK.k!==+process.env.LWFRAME)return;LW.push([pc,...r.map(x=>x>>>0),...LWA.map(a=>rd32(a)>>>0),f[(S.sp)&7],f[(S.sp+1)&7]]);};
export const LIM={v:0x44a1fff};   // DS limit as seen by lsl; int21/4A (dos.mjs) resizes it
export const dump=(a)=>{if(process.env.PICOUT&&!globalThis.dd){globalThis.dd=1;import('fs').then(fs=>fs.writeFileSync(process.env.PICOUT,m8.subarray(a>>>0,(a>>>0)+0x8000)));}};
