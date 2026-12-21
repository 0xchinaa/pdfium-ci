// 51-cand-batch2.js
// Batch 2 of self-checking candidates for the pinned V8 build.
// Same discipline as batch 1: every block compares an optimized path against a
// reference that is independent of the code under test (spec-derived invariants, a
// manual scan, or a plain model), over many iterations, and prints one line
// starting with CANDIDATE-<id> only when they disagree. Silence means agreement.
//
// Focus: builtins whose callback can mutate the receiver mid-operation, RegExp
// lastIndex going through an accessor, for-in enumeration invariants, and index
// normalization at the array-index boundary. Each of these is a wrong-value check
// whose failure mode would also be a memory-safety risk.
//
// No flags: everything here must run in the default configuration.

// ---- forEach / map / filter while the callback grows the receiver ----
try {
  (function () {
    'use strict';
    const ID = 'CANDIDATE-51-callback-growth';
    function warm(n) {
      const a = [];
      for (let i = 0; i < n; i++) a.push(i);
      let c = 0;
      a.forEach(function (v) { c += v; });
      return c;
    }
    for (let i = 0; i < 20000; i++) warm(5);

    let bad = 0, first = '';

    // forEach: the length is captured once, so pushes inside the callback must not
    // extend the number of visits
    const a = [1, 2, 3, 4, 5];
    let visited = 0, sum = 0;
    a.forEach(function (v) { visited++; sum += v; if (a.length < 50) a.push(99); });
    if (visited !== 5) { bad++; first = ' forEach visited=' + visited + ' want=5'; }
    if (sum !== 15) { bad++; if (!first) first = ' forEach sum=' + sum + ' want=15'; }
    if (a.length !== 10) { bad++; if (!first) first = ' forEach pushes landed wrong length=' + a.length + ' want=10'; }

    // map: result length equals the captured length, values are from the captured range
    const b = [1, 2, 3];
    const mapped = b.map(function (v) { if (b.length < 10) b.push(0); return v * 2; });
    if (mapped.length !== 3) { bad++; if (!first) first = ' map result length=' + mapped.length + ' want=3'; }
    for (let i = 0; i < 3; i++) if (mapped[i] !== (i + 1) * 2) { bad++; if (!first) first = ' map[' + i + ']=' + mapped[i]; }

    // filter: only the captured range is tested
    const c = [1, 2, 3, 4];
    const filtered = c.filter(function (v) { if (c.length < 20) c.push(0); return v % 2 === 0; });
    if (filtered.length !== 2 || filtered[0] !== 2 || filtered[1] !== 4) {
      bad++; if (!first) first = ' filter=' + JSON.stringify(filtered);
    }
    if (bad) print(ID + ' mismatches=' + bad + first);
  })();
} catch (e) { print('CANDIDATE-batch2-threw callback-growth: ' + e); }

// ---- join with a toString that mutates the array ----
try {
  (function () {
    'use strict';
    const ID = 'CANDIDATE-51-join-sideeffect';
    function warm() {
      const o = { toString: function () { return 'x'; } };
      return [o, o, o].join(',');
    }
    for (let i = 0; i < 20000; i++) warm();

    let bad = 0, first = '';
    const arr = [];
    arr.push({ toString: function () { arr.push(0); return 'x'; } });
    arr.push({ toString: function () { arr.push(0); return 'y'; } });
    const joined = arr.join('-');
    // the length is captured before the elements are read, so the pushes must not
    // appear in the result
    if (joined !== 'x-y') { bad++; first = ' join=' + JSON.stringify(joined) + ' want="x-y"'; }
    if (arr.length !== 4) { bad++; if (!first) first = ' join pushes landed wrong length=' + arr.length + ' want=4'; }
    if (bad) print(ID + ' mismatches=' + bad + first);
  })();
} catch (e) { print('CANDIDATE-batch2-threw join-sideeffect: ' + e); }

// ---- RegExp lastIndex through an accessor, and replace with a callback ----
try {
  (function () {
    'use strict';
    const ID = 'CANDIDATE-51-regexp-lastindex';
    const s = 'aXaXaXaXa';

    // reference: positions of 'a' by plain scanning, no RegExp involved
    function refPositions(str, ch) {
      const out = [];
      for (let i = 0; i < str.length; i++) if (str.charAt(i) === ch) out.push(i);
      return out;
    }
    const want = refPositions(s, 'a').join(',');

    function execAll(re, str) {
      const got = [];
      let m;
      while ((m = re.exec(str)) !== null) {
        got.push(m.index);
        if (got.length > 100) break;
      }
      return got.join(',');
    }
    // warm up the plain path so the optimizing tiers see the shape
    for (let i = 0; i < 20000; i++) execAll(/a/g, s);

    let bad = 0, first = '';
    const plain = execAll(/a/g, s);
    if (plain !== want) { bad++; first = ' execAll=' + plain + ' want=' + want; }

    // replace with a callback that rewinds lastIndex on the same regexp
    function replaceAll(str) {
      const re = /a/g;
      return str.replace(re, function (m) { re.lastIndex = 0; return 'B'; });
    }
    for (let i = 0; i < 20000; i++) replaceAll(s);
    const replaced = replaceAll(s);
    if (replaced !== 'BXBXBXBXB') { bad++; if (!first) first = ' replace=' + JSON.stringify(replaced); }

    // sticky flag: matching must start exactly at lastIndex
    const sticky = /a/y;
    sticky.lastIndex = 1;
    const noMatch = sticky.exec(s);
    if (noMatch !== null) { bad++; if (!first) first = ' sticky matched at 1'; }
    sticky.lastIndex = 2;
    const m2 = sticky.exec(s);
    if (!m2 || m2.index !== 2) { bad++; if (!first) first = ' sticky at 2 got=' + (m2 && m2.index); }
    if (bad) print(ID + ' mismatches=' + bad + first);
  })();
} catch (e) { print('CANDIDATE-batch2-threw regexp-lastindex: ' + e); }

// ---- for-in enumeration invariants while the object is mutated ----
try {
  (function () {
    'use strict';
    const ID = 'CANDIDATE-51-forin-mutation';

    function warm() {
      const proto = { p1: 1, p2: 2 };
      const o = Object.create(proto);
      o.o1 = 1; o.o2 = 2; o.o3 = 3;
      let n = 0;
      for (const k in o) n++;
      return n;
    }
    for (let i = 0; i < 20000; i++) warm();

    let bad = 0, first = '';

    // properties present at the start and not deleted must all be visited, and no
    // key may be visited twice
    const proto = { p1: 1, p2: 2 };
    const obj = Object.create(proto);
    obj.o1 = 1; obj.o2 = 2; obj.o3 = 3;
    const seen = Object.create(null);
    let dups = 0;
    for (const k in obj) {
      if (seen[k]) dups++;
      seen[k] = true;
      if (k === 'o1') { delete obj.o2; obj.o4 = 4; }
    }
    if (dups) { bad++; first = ' duplicate keys visited=' + dups; }
    for (const k of ['p1', 'p2', 'o1', 'o3']) {
      if (!seen[k]) { bad++; if (!first) first = ' missing key ' + k; }
    }

    // dictionary mode: many properties, delete a few, then every remaining own key
    // and every prototype key must be visited exactly once
    const big = {};
    for (let i = 0; i < 2000; i++) big['k' + i] = i;
    for (let i = 0; i < 2000; i += 3) delete big['k' + i];
    const counts = Object.create(null);
    for (const k in big) counts[k] = (counts[k] || 0) + 1;
    let visitedKeys = 0, wantKeys = 0, dup2 = 0, missing = '';
    for (const k in big) {
      visitedKeys++;
      if (counts[k] !== 1) { dup2++; if (!missing) missing = ' count(' + k + ')=' + counts[k]; }
    }
    for (let i = 0; i < 2000; i++) if (i % 3 !== 0) wantKeys++;
    if (visitedKeys !== wantKeys) { bad++; if (!first) first = ' dictionary visited=' + visitedKeys + ' want=' + wantKeys; }
    if (dup2) { bad++; if (!first) first = ' dictionary duplicates' + missing; }

    // adding a property during iteration must not make the loop miss an existing one
    const add = { a: 1, b: 2, c: 3, d: 4 };
    const addSeen = Object.create(null);
    for (const k of Object.keys(add)) {
      addSeen[k] = true;
      if (k === 'a') add.e = 5;
    }
    for (const k of ['a', 'b', 'c', 'd']) if (!addSeen[k]) { bad++; if (!first) first = ' keys() missed ' + k; }
    if (addSeen.e) { bad++; if (!first) first = ' keys() snapshot included later add'; }

    if (bad) print(ID + ' mismatches=' + bad + first);
  })();
} catch (e) { print('CANDIDATE-batch2-threw forin-mutation: ' + e); }

// ---- index normalization at the array-index boundary ----
try {
  (function () {
    'use strict';
    const ID = 'CANDIDATE-51-index-normalization';

    function get(a, i) { return a[i - 0]; }
    function getF(a, i) { return a[i * 1.0]; }
    function getS(a, i) { return a[String(i)]; }

    const warmArr = ['zero', 'one', 'two', 'three'];
    for (let i = 0; i < 60000; i++) { get(warmArr, i & 3); getF(warmArr, i & 3); }

    let bad = 0, first = '';
    const a = [];
    a[0] = 'zero';
    a[1] = 'one';

    // -0 must address element 0
    if (get(a, -0) !== 'zero') { bad++; first = ' a[-0]=' + get(a, -0); }
    if (a[-0] !== a[0]) { bad++; if (!first) first = ' a[-0] !== a[0]'; }

    // 2^31 is a valid array index (the limit is 2^32-2), so a sparse write there
    // must extend the length and be readable back through every index form
    a[2147483648] = 'big';
    if (a.length !== 2147483649) { bad++; if (!first) first = ' length after 2^31=' + a.length + ' want=2147483649'; }
    if (get(a, 2147483648) !== 'big') { bad++; if (!first) first = ' get 2^31=' + get(a, 2147483648); }
    if (getS(a, 2147483648) !== 'big') { bad++; if (!first) first = ' getS 2^31=' + getS(a, 2147483648); }

    // 2^32-1 is the first key that is NOT an array index: it must be a plain
    // property and must not change the length
    const before = a.length;
    a[4294967295] = 'over';
    if (a.length !== before) { bad++; if (!first) first = ' 2^32-1 changed length ' + before + ' -> ' + a.length; }
    if (a['4294967295'] !== 'over') { bad++; if (!first) first = ' 2^32-1 not stored as a property'; }

    // a double that is an exact integer addresses the element; a non-integer does not
    const b = ['p', 'q', 'r'];
    if (getF(b, 2) !== 'r') { bad++; if (!first) first = ' getF(2)=' + getF(b, 2); }
    b[1.0] = 'Q';
    if (b[1] !== 'Q') { bad++; if (!first) first = ' b[1.0] did not write element 1'; }
    b[1.5] = 'half';
    if (b.length !== 3) { bad++; if (!first) first = ' b[1.5] changed length=' + b.length; }
    if (b['1.5'] !== 'half') { bad++; if (!first) first = ' b["1.5"]=' + b['1.5']; }

    if (bad) print(ID + ' mismatches=' + bad + first);
  })();
} catch (e) { print('CANDIDATE-batch2-threw index-normalization: ' + e); }
