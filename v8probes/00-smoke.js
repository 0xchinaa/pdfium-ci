// Flags: --allow-natives-syntax
// 00-smoke.js: harness control. Must stay clean. Exercises baseline, Maglev and
// TurboFan tiers; if this reports, the harness itself is unsound and no other
// verdict from the same run counts.
function sum(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }
function box(o) { return o.x + o.y; }
const arr = [1, 2, 3, 4, 5, 6, 7, 8];
const obj = { x: 1, y: 2 };

%PrepareFunctionForOptimization(sum);
%PrepareFunctionForOptimization(box);
for (let i = 0; i < 50000; i++) { sum(arr); box(obj); }
%OptimizeFunctionOnNextCall(sum);
%OptimizeFunctionOnNextCall(box);
print("smoke: sum=" + sum(arr) + " box=" + box(obj));
print("smoke: ok");
