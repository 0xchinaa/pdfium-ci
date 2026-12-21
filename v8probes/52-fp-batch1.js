// 52-fp-batch1.js
// Behavior fingerprint probe, not a pass/fail check.
// Prints one FP-<n>=<value> line per case so the same probe can be run on both
// pinned builds and the two logs diffed. A difference between 15.9 and 16.1 on a
// case whose semantics did not change is a lead: it can be a bug fixed in that
// window, which would mean the shipped 15.9 build still has it.
// Everything here is deterministic and locale-independent on purpose.
// No flags.

(function () {
  'use strict';
  function out(n, v) { print('FP-' + n + '=' + v); }
  function j(v) { try { return JSON.stringify(v); } catch (e) { return 'JSONERR:' + e.name; } }
  function tryit(f) { try { return f(); } catch (e) { return 'THROW:' + e.name; } }

  // ---- array builtins and holes ----
  out(1, tryit(function () { const a = [1, , 3]; return j(a.concat([4, , 6])); }));
  out(2, tryit(function () { const a = [1, , 3]; return j(a.slice(0, 3)); }));
  out(3, tryit(function () { const a = [1, , 3]; return j(a.flat()); }));
  out(4, tryit(function () { const a = [1, 2, 3]; a[Symbol.isConcatSpreadable] = false; return j([0].concat(a)); }));
  out(5, tryit(function () { const a = [1, 2, 3]; a[Symbol.isConcatSpreadable] = false; return j(a.concat()); }));
  out(6, tryit(function () { class A extends Array {} const a = new A(); a.push(1, 2); const r = a.concat([3]); return r.constructor.name + ':' + j(r); }));
  out(7, tryit(function () { const a = [1, 2, 3]; return j(a.splice(1, 1, 9, 8)) + '|' + j(a); }));
  out(8, tryit(function () { const a = [1, 2, 3, 4]; return j(a.copyWithin(0, 2)) + '|' + a.length; }));
  out(9, tryit(function () { const a = [1, , 3]; return j(a.at(-1)) + '|' + j(a.at(1)); }));
  out(10, tryit(function () { const a = new Array(5); return j(a.findLast(function (v) { return v === undefined; })); }));

  // ---- species and constructors ----
  out(11, tryit(function () { class A extends Array { static get [Symbol.species]() { return Array; } } const a = new A(); a.push(1); const r = a.slice(); return r.constructor.name + ':' + j(r); }));
  out(12, tryit(function () { const a = [1, 2]; Object.defineProperty(a, 'constructor', { value: function (n) { this.n = n; } }); const r = a.concat([3]); return j(r.n) + ':' + j(r[0]); }));
  out(13, tryit(function () { const a = [1, 2, 3]; return j(Array.from(a, function (x) { return x * 2; })) + '|' + j(Array.of(1, 2)) + '|' + Array.isArray(Array.from({length: 2})); }));

  // ---- string and regexp ----
  out(14, tryit(function () { return j('a-b_c'.split(/[-_]/)) + '|' + j('abc'.split(/(b)/)); }));
  out(15, tryit(function () { return j('aaa'.replace(/a/g, function (m, i) { return String(i); })); }));
  out(16, tryit(function () { return j('a1b2'.replaceAll(/[0-9]/g, '#')); }));
  out(17, tryit(function () { return j(Array.from('a1b2'.matchAll(/([a-z])([0-9])/g), function (m) { return m[0] + ':' + m.index; })); }));
  out(18, tryit(function () { return j('x'.padStart(3, 'ab')) + '|' + j('x'.padEnd(4)) + '|' + j('  y '.trim()); }));
  out(19, tryit(function () { return j(/\u{1F600}/u.test('a\u{1F600}b')) + '|' + j('a\u{1F600}b'.length) + '|' + j(Array.from('a\u{1F600}b').length); }));
  out(20, tryit(function () { return j(/(?<n>\d+)/.exec('ab123').groups.n) + '|' + j('a1a2'.replace(/(?<d>\d)/g, '[$<d>]')); }));
  out(21, tryit(function () { const re = /a/g; re.lastIndex = 1; const m = re.exec('aaa'); return j([m && m.index, re.lastIndex]); }));
  out(22, tryit(function () { return j('Aa'.toLowerCase()) + '|' + j('\u0130'.toLowerCase().length) + '|' + j('strasse'.toUpperCase()); }));
  out(23, tryit(function () { return j(String.fromCodePoint(0x1F600).length) + '|' + j('\u{1F600}'.codePointAt(0)) + '|' + j('abc'.charCodeAt(5)); }));

  // ---- numbers ----
  out(24, tryit(function () { return j([(-0).toString(), Object.is(-0, 0 - 0), (0).toFixed(2), (-0).toFixed(1)]); }));
  out(25, tryit(function () { return j([1e21.toString(), (1e-7).toString(), (123.456).toFixed(1), (0.1 + 0.2).toString()]); }));
  out(26, tryit(function () { return j([parseInt('08'), parseInt('0x10'), Number('1_0'), Number(' 12 '), Number('12px')]); }));
  out(27, tryit(function () { return j([Math.round(-0.5), Math.round(0.5), Math.trunc(-0.9), Math.sign(-0), Math.max(-0, 0)]); }));
  out(28, tryit(function () { return j([Math.fround(0.1), Math.clz32(0), Math.clz32(-1), Math.imul(0x7fffffff, 2)]); }));
  out(29, tryit(function () { return j([Number.isSafeInteger(2 ** 53), 2 ** 53 + 1 === 2 ** 53, (2 ** 53).toString()]); }));
  out(30, tryit(function () { return j([(1234.5678).toPrecision(3), (255).toString(16), (255).toString(2)]); }));

  // ---- typed arrays ----
  out(31, tryit(function () { const a = new Uint8ClampedArray([1.5, 2.5, 3.5, -1, 300]); return j(Array.from(a)); }));
  out(32, tryit(function () { const a = new Int32Array([1, 2, 3]); return j(Array.from(a.map(function (x) { return x * 1e10; }))); }));
  out(33, tryit(function () { const b = new ArrayBuffer(8); const f = new Float64Array(b); f[0] = -0; const u = new Uint8Array(b); return j([Object.is(f[0], -0), u[7]]); }));
  out(34, tryit(function () { const a = new Uint8Array([1, 2, 3, 4]); return j(Array.from(a.subarray(1, 3))) + '|' + j(Array.from(a.slice(1, 3))); }));
  out(35, tryit(function () { const a = new Uint8Array(4); a.set([9, 8], 1); return j(Array.from(a)); }));

  // ---- objects, maps, sets ----
  out(36, tryit(function () { const o = {}; o.b = 1; o[2] = 2; o.a = 3; o[1] = 4; return j(Object.keys(o)); }));
  out(37, tryit(function () { const o = Object.create({p: 1}); o.a = 1; return j(Object.keys(o)) + '|' + j(Object.assign({}, o)); }));
  out(38, tryit(function () { const m = new Map([[NaN, 1], [-0, 2]]); return j([m.get(NaN), m.get(0), m.size]); }));
  out(39, tryit(function () { const s = new Set([1, 1, NaN, NaN, -0, 0]); return j([s.size, Array.from(s)]); }));
  out(40, tryit(function () { const o = {a: {b: [1, {c: 2}]}}; return j(JSON.parse(JSON.stringify(o))) + '|' + j(JSON.stringify({u: undefined, f: function () {}, n: NaN})); }));
  out(41, tryit(function () { const o = {}; Object.defineProperty(o, 'x', { get: function () { return 42; }, enumerable: true }); return j({...o}) + '|' + j(Object.getOwnPropertyDescriptor(o, 'x').get ? 'hasget' : 'noget'); }));
  out(42, tryit(function () { const t = Object.freeze({a: 1}); return j([Object.isFrozen(t), Object.isSealed(t), Object.isExtensible(t)]); }));

  // ---- proxies and reflect ----
  out(43, tryit(function () { const p = new Proxy([1, 2, 3], {}); return j([Array.isArray(p), p.length, j(p.slice(1))]); }));
  out(44, tryit(function () { const log = []; const p = new Proxy({}, { get: function (t, k) { log.push(String(k)); return 1; }, has: function () { return true; } }); return j([p.a, 'a' in p, log]); }));

  // ---- misc semantics ----
  out(45, tryit(function () { return j([typeof null, typeof undefined, typeof 1n, typeof Symbol()]) + '|' + j(1n + 2n); }));
  out(46, tryit(function () { const s = Symbol('x'); const o = {[s]: 1}; return j([Object.getOwnPropertySymbols(o).length, Reflect.ownKeys(o).length]); }));
  out(47, tryit(function () { return j([0 || 'a', '' ?? 'b', null ?? 'c', 0 ?? 'd']); }));
  out(48, tryit(function () { return j([...[1, 2], ...'ab', ...new Set([3])]); }));
  out(49, tryit(function () { function f(a, b) { return [a, b, arguments.length]; } return j(f(1, 2, 3)) + '|' + j(f.length); }));
  out(50, tryit(function () { const o = {a: 1}; const {a = 2, b = 3} = o; return j([a, b]); }));
  out(51, tryit(function () { class C { #p = 1; static getP(o) { return o.#p; } } return j(C.getP(new C())); }));
  out(52, tryit(function () { return j(new WeakRef({}) instanceof WeakRef) + '|' + typeof globalThis; }));
  out(53, tryit(function () { return j([String([1, [2, [3]]]), `${1}${'2'}`, [1, 2] + '']); }));
  out(54, tryit(function () { return j([Number.MAX_SAFE_INTEGER, Number.MIN_VALUE > 0, Number.EPSILON]); }));
  out(55, tryit(function () { return j([new Date(0).toISOString(), Date.parse('1970-01-01T00:00:00Z')]); }));
})();
