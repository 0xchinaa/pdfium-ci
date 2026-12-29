// 86-cand-wasm-trap-grow.js
// Candidate probe, second on the Wasm-to-JS boundary.
// Hypotheses:
//   H1  an exception thrown by an imported JS function unwinds through Wasm back into
//       JS; after catching it, Wasm must still work and the memory must still be the
//       same object with the same contents.
//   H2  the same when the imported function grows the memory before throwing: the grow
//       happened, the view taken before it is detached, and the next call writes into
//       the new buffer.
//   H3  a store above the pre-grow 64 KiB boundary in the same call that grew: the
//       address is beyond the old store, so a base pointer that was not reloaded after
//       the grow is a write into freed memory (ASAN) or a write into the wrong buffer.
//   H4  memory.buffer sampled between two calls that each grow: each view belongs to
//       the era it was taken in, and writes through the newest one land correctly.
// Module built by hand: two imports (grow, boom), two exported functions, one memory.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-86-wasm-trap-grow';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  if (typeof WebAssembly !== 'object') {
    print('OBS-skip no WebAssembly');
    print('86-ok');
    return;
  }

  // ---- encoder ---------------------------------------------------------------------
  function u32(n) { const o = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; o.push(b); } while (n); return o; }
  function i32s(n) {
    const o = []; let more = true;
    while (more) {
      let b = n & 0x7f; n >>= 7;
      if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) more = false; else b |= 0x80;
      o.push(b & 0xff);
    }
    return o;
  }
  function iconst(n) { return [0x41].concat(i32s(n)); }
  function str(s) { const b = Array.from(s).map(function (c) { return c.charCodeAt(0); }); return u32(b.length).concat(b); }
  function vec(items) { return u32(items.length).concat([].concat.apply([], items)); }
  function section(id, body) { return [id].concat(u32(body.length), body); }

  function buildModule() {
    const magic = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    const typeSec = section(1, vec([
      [0x60].concat(vec([]), vec([])),                          // t0: () -> ()
      [0x60].concat(vec([[0x7f]]), vec([[0x7f]]))               // t1: (i32) -> (i32)
    ]));
    const importSec = section(2, vec([
      str('env').concat(str('grow'), [0x00].concat(u32(0))),
      str('env').concat(str('boom'), [0x00].concat(u32(0)))
    ]));
    const funcSec = section(3, vec([u32(1), u32(0)]));          // func 2: t1, func 3: t0
    const memSec = section(5, vec([[0x01].concat(u32(1), u32(100))]));
    const exportSec = section(7, vec([
      str('runGrowStore').concat([0x00].concat(u32(2))),
      str('runThrow').concat([0x00].concat(u32(3))),
      str('mem').concat([0x02].concat(u32(0)))
    ]));
    // runGrowStore(addr): call grow; store8 at addr; return memory.size
    const bodyA = [].concat(
      vec([]),                                                  // no locals
      [0x10, 0x00],                                             // call grow
      [0x20, 0x00],                                             // local.get 0
      iconst(0xab),                                             // i32.const 171
      [0x3a, 0x00, 0x00],                                       // i32.store8
      [0x3f, 0x00],                                             // memory.size
      [0x0b]
    );
    // runThrow(): call boom; drop its result; end
    const bodyB = [].concat(
      vec([]),
      [0x10, 0x01],                                             // call boom
      iconst(1), [0x1a],                                        // i32.const 1; drop
      [0x0b]
    );
    const codeSec = section(10, vec([
      u32(bodyA.length).concat(bodyA),
      u32(bodyB.length).concat(bodyB)
    ]));
    return new Uint8Array(magic.concat(typeSec, importSec, funcSec, memSec, exportSec, codeSec));
  }

  // H1: a throw from the import unwinds; Wasm still works afterwards.
  run('H1', function () {
    let memory = null;
    const imports = {
      env: {
        grow: function () { memory.grow(1); },
        boom: function () { throw new RangeError('from js'); }
      }
    };
    const inst = new WebAssembly.Instance(new WebAssembly.Module(buildModule()), imports);
    memory = inst.exports.mem;
    let threw = null;
    try { inst.exports.runThrow(); } catch (e) { threw = e.name; }
    const pages = inst.exports.runGrowStore(8);
    const view = new Uint8Array(memory.buffer);
    print('OBS-H1 trap threw=' + threw + ' afterPages=' + pages + ' byte8=' + view[8] +
          ' bufferLen=' + memory.buffer.byteLength);
    expect(threw === 'RangeError', 'H1 trap gave ' + threw);
    expect(view[8] === 0xab, 'H1 store after a trap did not land: ' + view[8]);
    expect(pages === 2, 'H1 pages after one grow=' + pages + ' (expected 2)');
  });

  // H2/H3: grow then throw in the same import; the grow must have happened, the old
  // view must be detached, and the next call must write above the old 64 KiB boundary.
  run('H2-H3', function () {
    let memory = null;
    let growBeforeThrow = false;
    const imports = {
      env: {
        grow: function () { memory.grow(1); },
        boom: function () {
          if (growBeforeThrow) { memory.grow(1); growBeforeThrow = false; }
          throw new TypeError('after grow');
        }
      }
    };
    const inst = new WebAssembly.Instance(new WebAssembly.Module(buildModule()), imports);
    memory = inst.exports.mem;
    const oldView = new Uint8Array(memory.buffer);
    const oldLen = oldView.length;
    growBeforeThrow = true;
    let threw = null;
    try { inst.exports.runThrow(); } catch (e) { threw = e.name; }
    const afterThrowLen = memory.buffer.byteLength;

    // store at an address inside the second page: beyond the pre-grow 64 KiB
    const addr = 70000;
    const pages = inst.exports.runGrowStore(addr);
    const newView = new Uint8Array(memory.buffer);
    print('OBS-H2 growThenThrow threw=' + threw + ' oldLen=' + oldLen +
          ' afterThrowLen=' + afterThrowLen + ' pages=' + pages +
          ' newLen=' + newView.length + ' oldViewLen=' + oldView.length);
    print('OBS-H3 storeAt=' + addr + ' byte=' + newView[addr]);
    expect(threw === 'TypeError', 'H2 throw after grow gave ' + threw);
    expect(afterThrowLen === oldLen * 2, 'H2 grow did not take effect before the throw');
    expect(oldView.length === 0, 'H2 old view not detached: ' + oldView.length);
    expect(newView[addr] === 0xab, 'H3 store above the old boundary did not land: ' + newView[addr]);
  });

  // H4: a view per era, sampled between grows.
  run('H4', function () {
    let memory = null;
    const imports = { env: { grow: function () { memory.grow(1); }, boom: function () {} } };
    const inst = new WebAssembly.Instance(new WebAssembly.Module(buildModule()), imports);
    memory = inst.exports.mem;
    const eras = [];
    for (let i = 0; i < 4; i++) {
      const v = new Uint8Array(memory.buffer);
      v[0] = 0x10 + i;
      eras.push(v);
      inst.exports.runGrowStore(8);
    }
    const lens = eras.map(function (v) { return v.length; });
    const finals = eras.map(function (v) { return v[0]; });
    const cur = new Uint8Array(memory.buffer);
    print('OBS-H4 era lengths=' + lens.join(',') + ' era0 reads=' + finals.join(',') +
          ' currentLen=' + cur.length + ' pages=' + (cur.length / 65536));
    // only the newest era is live; every older one must be detached
    for (let i = 0; i < eras.length - 1; i++) {
      expect(eras[i].length === 0, 'H4 era ' + i + ' not detached: ' + eras[i].length);
    }
    expect(cur.length === 65536 * 5, 'H4 final length=' + cur.length + ' (expected 5 pages)');
    expect(cur[0] === 0x13, 'H4 newest era write=' + cur[0] + ' (expected 19)');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('86-ok');
  }
})();
