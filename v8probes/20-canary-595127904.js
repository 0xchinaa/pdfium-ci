// 20-canary-595127904.js
// Positive control #2 for the harness: V8 bug 595127904 (security dup 596776921),
// fixed on main as "[maglev] Don't fold HeapObject loads to Smi-admitting values"
// (16.1 a282af4c, cherry-picked to M160 as 45695e60). Verified absent at the pin
// ac27cdef (15.9.128.73): src/maglev/maglev-graph-optimizer.cc still calls
// REPLACE_AND_RETURN_IF_DONE(known_node_aspects().TryFindLoadedProperty(...))
// with no Smi-admitting guard.
// Adapted from test/mjsunit/turbolev/regress-595127904.js: mjsunit asserts replaced
// with prints + explicit markers so the result is readable from a CI log.
// Flags: --allow-natives-syntax --turbolev

const kHeap77 = %AllocateHeapNumberWithValue(77);
const a = {f: 1};
a.f = 's';
const b = {p: 0, f: 's', h: 's'};
b.f = {};
b.h = {};

function nop() {
  let s = 1;
  s = (s + 1) ^ (s + 2) ^ (s + 3) ^ (s + 4) ^ (s + 5) ^ (s + 6) ^ (s + 7);
  return f;
}

function f(o, n, doRead) {
  let x = n | 0x40000000;
  let w = 0;
  for (let i = 0;; i++) {
    o.f = x;
    if (i >= n) break;
    w ^= x;
    x = i === 0 ? (b.h = x ^ 2) : kHeap77;
  }
  if (doRead) {
    nop();
    b.h = o.f;
  }
  return w ^ x;
}

%PrepareFunctionForOptimization(nop);
%PrepareFunctionForOptimization(f);
f(a, 0, false);
f(b, 2, true);

%OptimizeFunctionOnNextCall(f);
f(b, 2, true);

print("canary: before HeapObjectVerify");
%HeapObjectVerify(b);
const smiF = %IsSmi(b.f);
const smiH = %IsSmi(b.h);
print("canary: IsSmi(f)=" + smiF + " IsSmi(h)=" + smiH + " b.h=" + b.h);
if (smiF !== smiH) print("CANARY-TAG-MISMATCH");
if (b.h !== 77) print("CANARY-VALUE-MISMATCH");
print("canary: done");
