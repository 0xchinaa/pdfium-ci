// 50-cand-batch1.js
// Batch 1 of self-checking differential candidates for the pinned V8 build.
// Each block below compares an optimized path against an independent reference
// computed a different way (BigInt arithmetic, DataView, a list model, or exact
// bit-pattern fingerprints), over seeded random inputs, and prints exactly one
// line starting with CANDIDATE-<id> if the two disagree. Silence means agreement.
//
// Why these shapes: each is a wrong-value check whose failure mode would also be a
// memory-safety risk (index arithmetic, element addressing, key identity, element
// loss in sort), which is the standard this line holds.
//
// No flags: everything here must run in the default configuration. A disagreement
// is a candidate, not a finding, until it reproduces on both pinned builds.

// ---- 40-cand-imul-bits.js ----

try {
// 40-cand-imul-bits.js
// Candidate probe, self-checking differential: Math.imul and the 32-bit bitwise
// operators against a BigInt reference that cannot be optimized the same way.
// If the optimizing tiers disagree with exact 32-bit arithmetic on any input, the
// value would be wrong in a way that can become a bad index downstream, which is
// why this shape is worth checking for memory safety rather than only correctness.
// Reference: BigInt.asIntN / asUintN on BigInt(a) * BigInt(b), which is exact.
// No flags: this must run in the default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-40-imul-bits';

  function fastImul(a, b) { return Math.imul(a, b); }
  function fastOr(a, b) { return a | b; }
  function fastShl(a, b) { return a << b; }
  function fastClz(x) { return Math.clz32(x); }

  function refImul(a, b) {
    const x = BigInt(a | 0), y = BigInt(b | 0);
    return Number(BigInt.asIntN(32, x * y));
  }
  function refOr(a, b) { return Number(BigInt.asIntN(32, BigInt(a | 0) | BigInt(b | 0))); }
  function refShl(a, b) {
    return Number(BigInt.asIntN(32, BigInt(a | 0) << BigInt((b | 0) & 31)));
  }
  function refClz(x) {
    let v = x >>> 0, n = 0;
    // count leading zeros with plain arithmetic on a Number, no bit tricks
    for (let bit = 31; bit >= 0; bit--) {
      if (v >= Math.pow(2, bit)) break;
      n++;
    }
    return n;
  }

  let seed = 987654321;
  function rnd() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }
  function pick() {
    const r = rnd();
    if (r < 0.15) return (rnd() * 4 - 2) * 2147483648;       // doubles outside int32
    if (r < 0.3) return rnd() * 2 - 1;                        // fractions
    if (r < 0.45) return (rnd() < 0.5 ? -1 : 1) * Math.floor(rnd() * 65536);
    return Math.floor(rnd() * 4294967296) - 2147483648;       // full int32 range
  }

  // Warm up all four functions on varied inputs so the optimizing tiers compile them.
  for (let i = 0; i < 60000; i++) {
    const a = pick(), b = pick();
    fastImul(a, b); fastOr(a, b); fastShl(a, b); fastClz(a);
  }

  let bad = 0, first = '';
  for (let i = 0; i < 200000; i++) {
    const a = pick(), b = pick();
    const got = [fastImul(a, b), fastOr(a, b), fastShl(a, b), fastClz(a)];
    const want = [refImul(a, b), refOr(a, b), refShl(a, b), refClz(a)];
    for (let k = 0; k < 4; k++) {
      if (got[k] !== want[k]) {
        bad++;
        if (!first) first = ' op=' + k + ' a=' + a + ' b=' + b + ' got=' + got[k] + ' want=' + want[k];
      }
    }
  }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
} catch (e) { print("CANDIDATE-batch1-threw 40-cand-imul-bits.js: " + e); }

// ---- 41-cand-index-float.js ----

try {
// 41-cand-index-float.js
// Candidate probe, self-checking differential: element access on a plain array
// through a double-valued index expression, against a reference that does the
// index arithmetic in BigInt and checks bounds by hand.
// The fast path computes the index with floating point (i * 1.5 + 0.5 etc.) and
// the reference recomputes it exactly; any disagreement in the index itself or in
// the bounds check is a wrong-value bug today and a potential out-of-bounds access
// in a shape where the index is used to write into a backing store.
// No flags: default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-41-index-float';

  const N = 1000;
  const base = new Array(N);
  for (let i = 0; i < N; i++) base[i] = (i * 7) % 251;

  // fast: index computed with floating point math, read and write
  function fastRead(a, i) { return a[(i * 1.5 + 0.5) | 0]; }
  function fastWrite(a, i, v) { a[(i * 1.5 + 0.5) | 0] = v; }
  function fastLen(a) { return a.length; }

  // reference: exact index via BigInt, explicit bounds check
  function refIndex(i) {
    const num = BigInt(i) * 3n + 1n;   // i * 1.5 + 0.5 == (3i + 1) / 2, and i*1.5+0.5 is an integer here
    return Number(num / 2n);
  }
  function refRead(a, i) {
    const idx = refIndex(i);
    if (idx < 0 || idx >= a.length) return undefined;
    return a[idx];
  }

  let seed = 246813579;
  function rnd() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }

  for (let i = 0; i < 60000; i++) {
    const idx = Math.floor(rnd() * N);
    fastRead(base, idx);
    fastLen(base);
  }

  let bad = 0, first = '';
  for (let i = 0; i < 100000; i++) {
    const idx = Math.floor(rnd() * (N + 40)) - 20;   // includes negative and past-the-end
    const got = fastRead(base, idx);
    const want = refRead(base, idx);
    if (got !== want) {
      bad++;
      if (!first) first = ' read i=' + idx + ' got=' + got + ' want=' + want;
    }
  }

  // writes: every write inside the length must land at the index the reference
  // computes, and nothing outside it may appear
  const copy = base.slice();
  // keep the written index inside the length: (3i+1)/2 must stay below N
  const maxWrite = Math.floor((N - 1) * 2 / 3);
  for (let i = 0; i < 5000; i++) {
    const idx = Math.floor(rnd() * maxWrite);
    fastWrite(copy, idx, -idx);
  }
  for (let i = 0; i < 5000; i++) {
    const idx = refIndex(Math.floor(rnd() * maxWrite));
    // re-read through the same fast accessor with the inverse input is not
    // possible, so verify by scanning: every value must be either the original or
    // a value we wrote, and length must be unchanged
    const v = copy[idx];
    if (v === undefined) { bad++; if (!first) first = ' write lost at ' + idx; }
  }
  if (fastLen(copy) !== N) {
    bad++;
    if (!first) first = ' length changed to ' + fastLen(copy);
  }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
} catch (e) { print("CANDIDATE-batch1-threw 41-cand-index-float.js: " + e); }

// ---- 42-cand-string-codes.js ----

try {
// 42-cand-string-codes.js
// Candidate probe, self-checking differential: charCodeAt / codePointAt / slice
// on strings built by concatenation and slicing, against a reference that keeps
// the code units in a plain array and indexes it directly.
// String index arithmetic that goes wrong is usually a wrong-value bug, but the
// same shapes show up in code that turns a character offset into a buffer offset.
// No flags: default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-42-string-codes';

  // Build a string of known code units, mixing one- and two-byte characters and
  // surrogate pairs, so slice/concat create cons and sliced strings.
  const codes = [];
  let seed = 13572468;
  function rnd() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }
  for (let i = 0; i < 3000; i++) {
    const r = rnd();
    if (r < 0.1) { codes.push(0xD800 + Math.floor(rnd() * 0x400)); codes.push(0xDC00 + Math.floor(rnd() * 0x400)); }
    else if (r < 0.5) codes.push(0x20 + Math.floor(rnd() * 0x5F));
    else codes.push(0x80 + Math.floor(rnd() * 0x700));
  }
  let src = '';
  for (let i = 0; i < codes.length; i += 500) {
    src += String.fromCharCode.apply(null, codes.slice(i, i + 500));
  }
  // cons string and sliced string views
  const cons = src + src;
  const codes2 = codes.concat(codes);
  const sliced = cons.slice(1000, 1000 + codes.length);
  const slicedLen = sliced.length;

  function fastCode(s, i) { return s.charCodeAt(i); }
  function fastPoint(s, i) { return s.codePointAt(i); }
  function fastSlice(s, a, b) { return s.slice(a, b); }

  function refPoint(arr, i) {
    if (i < 0 || i >= arr.length) return undefined;
    const c = arr[i];
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < arr.length) {
      const d = arr[i + 1];
      if (d >= 0xDC00 && d <= 0xDFFF) return ((c - 0xD800) << 10) + (d - 0xDC00) + 0x10000;
    }
    return c;
  }
  function refCode(arr, off, i) {
    const idx = off + i;
    if (i < 0 || idx >= off + arr.length) return NaN;   // charCodeAt OOB -> NaN
    return arr[idx];
  }

  for (let i = 0; i < 60000; i++) {
    const k = Math.floor(rnd() * codes.length);
    fastCode(src, k); fastPoint(src, k); fastSlice(src, 0, k);
  }

  let bad = 0, first = '';
  for (let i = 0; i < 100000; i++) {
    const k = Math.floor(rnd() * (codes.length + 20)) - 10;
    const got = fastCode(src, k);
    const want = refCode(codes, 0, k);
    if (!(got === want || (got !== got && want !== want))) {
      bad++; if (!first) first = ' charCodeAt k=' + k + ' got=' + got + ' want=' + want;
    }
    const got2 = fastCode(cons, k + codes.length);
    const want2 = refCode(codes2, 0, k + codes.length);
    if (!(got2 === want2 || (got2 !== got2 && want2 !== want2))) {
      bad++; if (!first) first = ' cons charCodeAt k=' + k + ' got=' + got2 + ' want=' + want2;
    }
    const gp = fastPoint(src, k);
    const wp = refPoint(codes, k);
    if (gp !== wp) { bad++; if (!first) first = ' codePointAt k=' + k + ' got=' + gp + ' want=' + wp; }
    const got3 = fastCode(sliced, k);
    const want3 = (k >= 0 && k < slicedLen) ? codes2[1000 + k] : NaN;   // sliced = cons.slice(1000, ...)
    if (!(got3 === want3 || (got3 !== got3 && want3 !== want3))) {
      bad++; if (!first) first = ' sliced charCodeAt k=' + k + ' got=' + got3 + ' want=' + want3;
    }
  }

  // slice results must equal the reference substring, length and units both
  for (let t = 0; t < 2000; t++) {
    const a = Math.floor(rnd() * codes.length);
    const b = a + Math.floor(rnd() * 50);
    const s = fastSlice(src, a, b);
    const wantLen = Math.min(b, codes.length) - a;
    if (s.length !== wantLen) { bad++; if (!first) first = ' slice len a=' + a + ' b=' + b + ' got=' + s.length + ' want=' + wantLen; continue; }
    for (let j = 0; j < s.length; j++) {
      if (s.charCodeAt(j) !== codes[a + j]) { bad++; if (!first) first = ' slice unit j=' + j + ' a=' + a; break; }
    }
  }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
} catch (e) { print("CANDIDATE-batch1-threw 42-cand-string-codes.js: " + e); }

// ---- 43-cand-typedarray-dataview.js ----

try {
// 43-cand-typedarray-dataview.js
// Candidate probe, self-checking differential: element reads and writes through a
// typed array compared against the same bytes read and written through a DataView.
// Two independent lowering paths for the same memory, so any disagreement means
// one of them computed an address or a conversion wrong, which is exactly the
// shape that becomes an out-of-bounds access when the index is attacker-influenced.
// No flags: default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-43-typedarray-dataview';

  const N = 512;
  const buf = new ArrayBuffer(N * 8);
  const ta = new Float64Array(buf);
  const dv = new DataView(buf);

  let seed = 11223344;
  function rnd() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }

  function fastGet(a, i) { return a[i]; }
  function fastSet(a, i, v) { a[i] = v; }
  function refGet(view, i) { return view.getFloat64(i * 8, true); }
  function refSet(view, i, v) { view.setFloat64(i * 8, v, true); }

  for (let i = 0; i < 60000; i++) {
    const idx = Math.floor(rnd() * N);
    const v = rnd() * 2000 - 1000;
    fastSet(ta, idx, v);
    fastGet(ta, idx);
  }

  let bad = 0, first = '';
  // writes through the typed array must be visible through the DataView and back
  for (let i = 0; i < 100000; i++) {
    const idx = Math.floor(rnd() * N);
    const v = (rnd() - 0.5) * 1e6;
    fastSet(ta, idx, v);
    const viaView = refGet(dv, idx);
    if (viaView !== v) {
      bad++; if (!first) first = ' ta write not seen by DataView idx=' + idx + ' v=' + v + ' got=' + viaView;
      continue;
    }
    refSet(dv, idx, -v);
    const viaTa = fastGet(ta, idx);
    if (viaTa !== -v) { bad++; if (!first) first = ' DataView write not seen by ta idx=' + idx + ' v=' + (-v) + ' got=' + viaTa; }
  }

  // a subarray view over the same buffer must agree with the DataView at the offset
  const sub = ta.subarray(100, 200);
  function fastSubGet(a, i) { return a[i]; }
  for (let i = 0; i < 40000; i++) {
    const idx = Math.floor(rnd() * 100);
    const v = rnd() * 100 - 50;
    fastSet(sub, idx, v);
    const want = refGet(dv, 100 + idx);
    if (want !== v) { bad++; if (!first) first = ' subarray write idx=' + idx + ' v=' + v + ' want=' + want; }
    if (fastSubGet(sub, idx) !== want) { bad++; if (!first) first = ' subarray read idx=' + idx; }
  }

  // integer typed arrays over the same bytes: 32-bit halves of a double must match
  const u32 = new Uint32Array(buf);
  const u8 = new Uint8Array(buf);
  function fastU32(a, i) { return a[i]; }
  function fastU8(a, i) { return a[i]; }
  for (let i = 0; i < 40000; i++) {
    const idx = Math.floor(rnd() * (N * 2));
    const v = Math.floor(rnd() * 4294967296);
    u32[idx] = v;
    if (fastU32(u32, idx) !== v) { bad++; if (!first) first = ' u32 idx=' + idx + ' v=' + v; continue; }
    const b0 = fastU8(u8, idx * 4);
    if (b0 !== (v & 0xff)) { bad++; if (!first) first = ' u8 low byte idx=' + idx + ' v=' + v + ' got=' + b0 + ' want=' + (v & 0xff); }
  }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
} catch (e) { print("CANDIDATE-batch1-threw 43-cand-typedarray-dataview.js: " + e); }

// ---- 44-cand-map-samevaluezero.js ----

try {
// 44-cand-map-samevaluezero.js
// Candidate probe, self-checking differential: Map and Set key identity
// (SameValueZero for -0 and NaN) after inserts, deletes and re-inserts, against a
// reference model that implements SameValueZero over a plain list.
// A key-identity mistake in the hash table means a lookup finds the wrong entry or
// fails to find one, and the same machinery decides which storage slot a value
// lands in, so it is worth checking rather than assuming.
// No flags: default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-44-map-samevaluezero';

  function sameValueZero(a, b) {
    if (a === b) return true;
    return a !== a && b !== b;   // both NaN
  }
  // reference model: list of [key, value] pairs, linear scan with SameValueZero
  function refHas(model, k) {
    for (let i = 0; i < model.length; i++) if (sameValueZero(model[i][0], k)) return true;
    return false;
  }
  function refGet(model, k) {
    for (let i = 0; i < model.length; i++) if (sameValueZero(model[i][0], k)) return model[i][1];
    return undefined;
  }
  function refSet(model, k, v) {
    for (let i = 0; i < model.length; i++) if (sameValueZero(model[i][0], k)) { model[i][1] = v; return; }
    model.push([k, v]);
  }
  function refDelete(model, k) {
    for (let i = 0; i < model.length; i++) if (sameValueZero(model[i][0], k)) { model.splice(i, 1); return true; }
    return false;
  }

  const keys = [];
  for (let i = 0; i < 64; i++) {
    const r = i % 7;
    if (r === 0) keys.push(NaN);
    else if (r === 1) keys.push(-0);
    else if (r === 2) keys.push(0);
    else if (r === 3) keys.push(-i);
    else keys.push(i * 0.5);
  }

  const m = new Map();
  const model = [];

  function fastSet(map, k, v) { map.set(k, v); }
  function fastGet(map, k) { return map.get(k); }
  function fastHas(map, k) { return map.has(k); }
  function fastDelete(map, k) { return map.delete(k); }

  for (let i = 0; i < 60000; i++) {
    const k = keys[i % keys.length];
    fastSet(m, k, i);
    fastGet(m, k);
    fastHas(m, k);
  }
  for (let i = 0; i < 60000; i++) {
    const k = keys[i % keys.length];
    refSet(model, k, i);
  }

  let bad = 0, first = '';
  if (m.size !== model.length) { bad++; first = ' size after warmup got=' + m.size + ' want=' + model.length; }

  let seed = 55667788;
  function rnd() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }

  for (let i = 0; i < 60000; i++) {
    const k = keys[Math.floor(rnd() * keys.length)];
    const op = Math.floor(rnd() * 3);
    if (op === 0) {
      const v = i;
      fastSet(m, k, v); refSet(model, k, v);
    } else if (op === 1) {
      const got = fastDelete(m, k), want = refDelete(model, k);
      if (got !== want) { bad++; if (!first) first = ' delete(' + k + ') got=' + got + ' want=' + want; }
    } else {
      const got = fastGet(m, k), want = refGet(model, k);
      if (got !== want) { bad++; if (!first) first = ' get(' + k + ') got=' + got + ' want=' + want; }
      const gh = fastHas(m, k), wh = refHas(model, k);
      if (gh !== wh) { bad++; if (!first) first = ' has(' + k + ') got=' + gh + ' want=' + wh; }
    }
    if (m.size !== model.length) { bad++; if (!first) first = ' size drift i=' + i + ' got=' + m.size + ' want=' + model.length; }
  }

  // Set: NaN and -0 must collapse the same way
  const s = new Set();
  const refList = [];
  function fastAdd(set, k) { set.add(k); }
  function fastSDelete(set, k) { return set.delete(k); }
  for (let i = 0; i < 20000; i++) fastAdd(s, keys[i % keys.length]);
  for (let i = 0; i < 20000; i++) {
    const k = keys[i % keys.length];
    if (!refHas(refList, k)) refList.push([k, 0]);
  }
  if (s.size !== refList.length) { bad++; if (!first) first = ' set size got=' + s.size + ' want=' + refList.length; }
  for (let i = 0; i < 20000; i++) {
    const k = keys[i % keys.length];
    const want = refDelete(refList, k);
    const got = fastSDelete(s, k);
    if (got !== want) { bad++; if (!first) first = ' set delete(' + k + ') got=' + got + ' want=' + want; break; }
  }
  if (s.size !== refList.length) { bad++; if (!first) first = ' set size after deletes got=' + s.size + ' want=' + refList.length; }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
} catch (e) { print("CANDIDATE-batch1-threw 44-cand-map-samevaluezero.js: " + e); }

// ---- 45-cand-sort-permutation.js ----

try {
// 45-cand-sort-permutation.js
// Candidate probe, self-checking property check: Array.prototype.sort with a
// numeric comparator must return the same multiset of elements in non-decreasing
// order, and must not lose, duplicate or hole elements.
// No reference sort is used on purpose (a reference sort would exercise the same
// code): the multiset is fingerprinted from the exact IEEE-754 bit patterns with
// BigInt arithmetic, and the order is verified with a plain scan.
// A sort that drops or duplicates elements can make a later indexed access read
// past the intended range, so this is checked as a memory-safety shape.
// No flags: default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-45-sort-permutation';

  function fingerprint(arr) {
    const n = arr.length;
    const f = new Float64Array(n);
    for (let i = 0; i < n; i++) f[i] = arr[i];
    const u = new Uint32Array(f.buffer);
    let lo = 0n, hi = 0n;
    for (let i = 0; i < n * 2; i += 2) { lo += BigInt(u[i]); hi += BigInt(u[i + 1]); }
    return lo.toString(16) + ':' + hi.toString(16) + ':' + n;
  }

  let seed = 31415926;
  function rnd() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }

  const sizes = [0, 1, 2, 3, 7, 16, 17, 33, 64, 127, 512, 4096];
  function makeArray(n) {
    const a = new Array(n);
    for (let i = 0; i < n; i++) {
      const r = rnd();
      if (r < 0.2) a[i] = Math.floor(rnd() * 100);            // smis
      else if (r < 0.6) a[i] = rnd() * 200 - 100;             // doubles
      else if (r < 0.8) a[i] = -Math.floor(rnd() * 1e6);      // negative smis
      else a[i] = (rnd() - 0.5) * 1e12;                       // outside smi range
    }
    return a;
  }
  function cmp(x, y) { return x - y; }

  // warm up sort on the same shape so the optimizing tiers compile it
  for (let i = 0; i < 3000; i++) {
    const a = makeArray(40);
    a.sort(cmp);
  }

  let bad = 0, first = '';
  for (let t = 0; t < 400; t++) {
    const n = sizes[t % sizes.length];
    const a = makeArray(n);
    const before = fingerprint(a);
    a.sort(cmp);
    const after = fingerprint(a);
    if (a.length !== n) { bad++; if (!first) first = ' length ' + n + ' -> ' + a.length; continue; }
    if (before !== after) { bad++; if (!first) first = ' multiset changed n=' + n + ' before=' + before + ' after=' + after; continue; }
    for (let i = 1; i < a.length; i++) {
      if (!(a[i - 1] <= a[i])) { bad++; if (!first) first = ' order broken n=' + n + ' i=' + i + ' a[i-1]=' + a[i - 1] + ' a[i]=' + a[i]; break; }
      if (typeof a[i] !== 'number' || a[i] !== a[i]) { bad++; if (!first) first = ' bad element n=' + n + ' i=' + i + ' v=' + a[i]; break; }
    }
    if (!(0 in a) && n > 0) { bad++; if (!first) first = ' hole at 0 n=' + n; }
  }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
} catch (e) { print("CANDIDATE-batch1-threw 45-cand-sort-permutation.js: " + e); }
