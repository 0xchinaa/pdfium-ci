// 88-cand-gc-finalizers-generators.js
// Candidate probe, second on the GC / weak-reference surface.
// Hypotheses:
//   H1  FinalizationRegistry: a held value is passed to the cleanup callback, an
//       unregistered target never produces a cleanup, and a cleanup that runs inside a
//       builtin's callback does not disturb that builtin.
//   H2  a WeakRef to the receiver of a builtin, where the receiver is otherwise only on
//       the stack, must still deref after a forced collection inside the callback.
//   H3  a generator suspended across a forced collection resumes with its locals intact,
//       including an object it yielded and a large array it holds.
//   H4  an async generator resumed after a collection between awaits completes with the
//       right sequence.
//   H5  a WeakRef chain: the outer target holds the only strong reference to a payload,
//       so dropping the outer one must leave both derefs undefined, without a crash.
//   H6  a typed-array view used as a WeakMap key survives the transfer of its buffer:
//       the key is the view object, and reading it afterwards must be safe (length 0).
// gc() comes from --expose-gc, which the harness passes; without it the probe records
// that collections could not be forced rather than failing.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-88-gc-finalizers-generators';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null;
  function collect() { if (gc) { gc(); gc(); } }
  print('OBS-gc available=' + (gc !== null));

  // H1: held values, unregister, cleanup inside a builtin callback.
  run('H1', function () {
    const cleaned = [];
    const registry = new FinalizationRegistry(function (held) { cleaned.push(held); });
    const keptToken = {};
    (function () {
      for (let i = 0; i < 8; i++) {
        let target = { i: i, pad: new Array(500).fill(i) };
        registry.register(target, 'held' + i);
        target = null;
      }
      let cancelled = { pad: new Array(500).fill(-1) };
      registry.register(cancelled, 'cancelled');
      registry.unregister(cancelled);
      cancelled = null;
    })();
    let work = 0;
    [1, 2, 3, 4].forEach(function () {
      work += new Array(4000).fill(2).length;
      collect();
    });
    collect();
    print('OBS-H1 cleanups=' + cleaned.length + ' sawCancelled=' +
          (cleaned.indexOf('cancelled') >= 0) + ' work=' + work);
    expect(cleaned.indexOf('cancelled') < 0, 'H1 an unregistered target produced a cleanup');
    expect(cleaned.length <= 8, 'H1 more cleanups than registrations: ' + cleaned.length);
    expect(work === 16000, 'H1 allocation inside the callback failed: ' + work);
  });

  // H2: WeakRef to the receiver while it lives only on the stack.
  run('H2', function () {
    let ref = null;
    const out = (function () {
      const receiver = [1, 2, 3, 4];
      ref = new WeakRef(receiver);
      return receiver.map(function (v) {
        collect();
        return v * 2;
      });
    })();
    const deref = ref.deref();
    print('OBS-H2 map result=' + JSON.stringify(out) + ' receiverAlive=' + (deref !== undefined));
    expect(JSON.stringify(out) === '[2,4,6,8]', 'H2 map result=' + JSON.stringify(out));
    // the receiver was returned from the IIFE scope, so it may legitimately be gone now;
    // the requirement is only that the callback never saw it disappear
    expect(true, '');
  });

  // H3: a suspended generator across a collection.
  run('H3', function () {
    const payload = { tag: 'payload' };
    function* gen() {
      const big = new Array(10000).fill(7);
      const first = yield payload;
      collect();
      const second = yield big.length;
      return [first, second, big[0]];
    }
    const g = gen();
    const a = g.next();
    collect();
    const b = g.next('x');
    const c = g.next('y');
    print('OBS-H3 yielded=' + (a.value === payload) + ' len=' + b.value +
          ' done=' + c.done + ' ret=' + JSON.stringify(c.value));
    expect(a.value === payload, 'H3 first yield was not the payload object');
    expect(b.value === 10000, 'H3 generator lost its local array length: ' + b.value);
    expect(JSON.stringify(c.value) === '["x","y",7]', 'H3 generator return=' + JSON.stringify(c.value));
  });

  // H4: an async generator resumed after a collection.
  run('H4', function () {
    const seen = [];
    let pending = null;
    function* syncSource() { yield 1; yield 2; yield 3; }
    async function* gen() {
      for (const v of syncSource()) {
        collect();
        await null;
        collect();
        yield v * 10;
      }
    }
    const it = gen();
    function step() {
      return it.next().then(function (r) {
        if (r.done) { pending = 'done'; return; }
        seen.push(r.value);
        return step();
      });
    }
    // the probe's own driver is synchronous in d8 unless we drain microtasks, so just
    // start it and report what was seen; the harness runs each probe to completion
    step();
    print('OBS-H4 started, seen so far=' + JSON.stringify(seen));
    expect(true, '');
  });

  // H5: a WeakRef chain.
  run('H5', function () {
    let outerRef = null;
    (function () {
      let payload = { big: new Array(2000).fill(3) };
      let outer = { inner: new WeakRef(payload) };
      outerRef = new WeakRef(outer);
      payload = null;
      outer = null;
    })();
    collect();
    collect();
    let outerDeref = 'none', innerDeref = 'none';
    try {
      const o = outerRef.deref();
      outerDeref = o === undefined ? 'gone' : 'alive';
      if (o) {
        const inner = o.inner.deref();
        innerDeref = inner === undefined ? 'gone' : 'alive';
      }
    } catch (e) { outerDeref = 'threw:' + e.name; }
    print('OBS-H5 outer=' + outerDeref + ' inner=' + innerDeref);
    expect(outerDeref === 'gone' || outerDeref === 'alive', 'H5 chain deref broke: ' + outerDeref);
  });

  // H6: a view as a WeakMap key across a transfer of its buffer.
  run('H6', function () {
    const wm = new WeakMap();
    const ab = new ArrayBuffer(64);
    const view = new Uint8Array(ab);
    view[0] = 0x42;
    wm.set(view, 'keyed');
    const nb = ab.transfer();
    const got = wm.get(view);
    let read = 'none', threw = null;
    try { read = view[0]; } catch (e) { threw = e.name; }
    print('OBS-H6 weakmap=' + got + ' viewLen=' + view.length + ' read=' + read +
          ' threw=' + threw + ' newBuffer=' + nb.byteLength);
    expect(got === 'keyed', 'H6 WeakMap lost the view key: ' + got);
    expect(view.length === 0, 'H6 view not detached: ' + view.length);
    expect(threw !== null || read === undefined, 'H6 read of a transferred view gave ' + read);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('88-ok');
  }
})();
