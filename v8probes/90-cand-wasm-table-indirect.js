// 90-cand-wasm-table-indirect.js
// Candidate probe, third on the Wasm-to-JS boundary: the indirect call path, which the
// earlier probes did not touch.
// Hypotheses:
//   H1  call_indirect to an in-range slot runs the function the element segment put
//       there, and its side effect lands in memory.
//   H2  table.grow from JS or from Wasm makes new slots exist as null: an indirect call
//       to a newly grown slot must trap (RuntimeError), never read an out-of-bounds
//       element.
//   H3  an indirect call past the current table end must trap, not read the table's
//       backing store out of bounds.
//   H4  a slot replaced through WebAssembly.Table.set from JS while Wasm holds the
//       index: the next call_indirect must run the new function.
//   H5  after a trap from call_indirect, the instance still works and the table is
//       unchanged.
// Module built by hand: one import, a table of funcref with min 1 / max 10, an active
// element segment holding two functions, and exported run/growTable/mem.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-90-wasm-table-indirect';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  if (typeof WebAssembly !== 'object') {
    print('OBS-skip no WebAssembly');
    print('90-ok');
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
      [0x60].concat(vec([]), vec([])),                        // t0: () -> ()
      [0x60].concat(vec([[0x7f]]), vec([[0x7f]]))             // t1: (i32) -> (i32)
    ]));
    const importSec = section(2, vec([
      str('env').concat(str('grow'), [0x00].concat(u32(0)))   // func 0
    ]));
    const funcSec = section(3, vec([u32(1), u32(1), u32(1), u32(1)]));  // funcs 1..4, all t1
    const tableSec = section(4, vec([[0x70, 0x01].concat(u32(2), u32(10))]));  // funcref, min 2 (the element segment fills both), max 10
    const memSec = section(5, vec([[0x01].concat(u32(1), u32(4))]));
    const exportSec = section(7, vec([
      str('run').concat([0x00].concat(u32(3))),
      str('growTable').concat([0x00].concat(u32(4))),
      str('mem').concat([0x02].concat(u32(0))),
      str('table').concat([0x01].concat(u32(0)))
    ]));
    const elemSec = section(9, vec([
      [0x00].concat(iconst(0), [0x0b], vec([u32(1), u32(2)]))  // active, table 0, offset 0, funcs [1,2]
    ]));
    // f1: store 0x11 at 0, return the argument
    const f1 = [].concat(vec([]), iconst(0), iconst(0x11), [0x3a, 0x00, 0x00], [0x20, 0x00, 0x0b]);
    // f2: store 0x22 at 8, return the argument
    const f2 = [].concat(vec([]), iconst(8), iconst(0x22), [0x3a, 0x00, 0x00], [0x20, 0x00, 0x0b]);
    // run(idx): call_indirect t1 with argument 0 and index idx
    const f3 = [].concat(vec([]), iconst(0), [0x20, 0x00], [0x11].concat(u32(1), u32(0)), [0x0b]);
    // growTable(delta): table.grow with a null ref
    const f4 = [].concat(vec([]), [0xd0, 0x70], [0x20, 0x00], [0xfc, 0x0f].concat(u32(0)), [0x0b]);
    const codeSec = section(10, vec([
      u32(f1.length).concat(f1),
      u32(f2.length).concat(f2),
      u32(f3.length).concat(f3),
      u32(f4.length).concat(f4)
    ]));
    return new Uint8Array(magic.concat(typeSec, importSec, funcSec, tableSec, memSec, exportSec, elemSec, codeSec));
  }

  let inst = null;
  run('build', function () {
    inst = new WebAssembly.Instance(new WebAssembly.Module(buildModule()), { env: { grow: function () {} } });
    expect(typeof inst.exports.run === 'function', 'build: run not exported');
  });
  if (!inst) { print(ID + ' build failed'); return; }

  // H1: in-range indirect calls
  run('H1', function () {
    const a = inst.exports.run(0);
    const b = inst.exports.run(1);
    const mem = new Uint8Array(inst.exports.mem.buffer);
    print('OBS-H1 run(0)=' + a + ' run(1)=' + b + ' b0=' + mem[0] + ' b8=' + mem[8]);
    expect(a === 0 && b === 0, 'H1 indirect calls returned ' + a + ',' + b);
    expect(mem[0] === 0x11, 'H1 f1 side effect missing: ' + mem[0]);
    expect(mem[8] === 0x22, 'H1 f2 side effect missing: ' + mem[8]);
  });

  // H3: an index past the table end must trap
  run('H3', function () {
    let threw = null;
    try { inst.exports.run(100); } catch (e) { threw = e.name; }
    print('OBS-H3 run(100) threw=' + threw);
    expect(threw === 'RuntimeError', 'H3 out-of-range indirect call gave ' + threw);
  });

  // H2: grow the table, then call a new slot
  run('H2', function () {
    const before = inst.exports.table.length;
    const ret = inst.exports.growTable(5);
    const after = inst.exports.table.length;
    let threw = null;
    try { inst.exports.run(before + 2); } catch (e) { threw = e.name; }
    print('OBS-H2 tableLen ' + before + ' -> ' + after + ' growReturn=' + ret +
          ' callNewSlotThrew=' + threw);
    expect(after === before + 5, 'H2 table length=' + after + ' (expected ' + (before + 5) + ')');
    expect(threw === 'RuntimeError', 'H2 call to a grown null slot gave ' + threw);
  });

  // H4: replace a slot from JS while Wasm holds the index
  run('H4', function () {
    const f2 = inst.exports.table.get(1);
    expect(typeof f2 === 'function', 'H4 table.get(1) is not callable');
    inst.exports.table.set(1, inst.exports.table.get(0));   // point slot 1 at f1
    const r = inst.exports.run(1);
    const mem = new Uint8Array(inst.exports.mem.buffer);
    print('OBS-H4 after set: run(1)=' + r + ' b0=' + mem[0] + ' b8=' + mem[8]);
    expect(r === 0, 'H4 run(1) after set returned ' + r);
    inst.exports.table.set(1, f2);                          // restore
  });

  // H5: after a trap, the instance still works
  run('H5', function () {
    let threw = null;
    try { inst.exports.run(1000); } catch (e) { threw = e.name; }
    const r = inst.exports.run(0);
    const mem = new Uint8Array(inst.exports.mem.buffer);
    print('OBS-H5 trap=' + threw + ' then run(0)=' + r + ' b0=' + mem[0] +
          ' tableLen=' + inst.exports.table.length);
    expect(threw === 'RuntimeError', 'H5 trap gave ' + threw);
    expect(r === 0, 'H5 call after a trap returned ' + r);
    expect(mem[0] === 0x11, 'H5 f1 side effect after a trap: ' + mem[0]);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('90-ok');
  }
})();
