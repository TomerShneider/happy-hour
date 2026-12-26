import test from 'node:test';
import assert from 'node:assert/strict';
import * as r from './rota.js';
const base = r.normalize({ start: '2026-12-31', everyWeeks: 1, hosts: ['A', 'B', 'C'] });
const names = (c, n = 6) => r.schedule(c, n).map((t) => t.host ?? '-').join('');

test('repeats in order, weekly, across the year end', () => {
  assert.equal(names(base), 'ABCABC');
  assert.deepEqual(r.schedule(base, 2).map((t) => t.date), ['2026-12-31', '2027-01-07']);
});
test('moves on the day after, not on the day', () => {
  assert.equal(names(r.rebase(base, '2026-12-26')), 'ABCABC');
  assert.equal(names(r.rebase(base, '2026-12-31')), 'ABCABC');
  const c = r.rebase(base, '2027-01-01');
  assert.equal(c.start, '2027-01-07');
  assert.equal(names(c), 'BCABCA');
});
test('skip, swap, call off, put back', () => {
  assert.equal(names(r.skip(base, 0)), 'BCABCA');
  assert.equal(names(r.skip(base, 1)), 'ACABCA');
  assert.equal(names(r.swap(base, 0, 2)), 'CBAABC');
  const off = r.callOff(base, 1);
  assert.equal(names(off), 'A-BCAB');
  assert.equal(names(r.putBack(off, 1)), 'ABCABC');
});
test('rebasing never changes who hosts on a given date', () => {
  const c = r.callOff(r.swap(r.skip(base, 1), 0, 2), 3);
  const all = r.schedule(c, 40);
  for (let d = 0; d < 150; d++) {
    const today = r.toISO(r.dayNumber('2026-12-31') + d);
    const want = all.filter((t) => t.date >= today).slice(0, 10);
    assert.deepEqual(r.schedule(r.rebase(c, today), 10), want);
  }
});
test('people edits', () => {
  assert.equal(names(r.addHost(base, 'D')), 'ABCDAB');
  assert.equal(names(r.removeHost(base, 1)), 'ACACAC');
  assert.equal(names(r.moveUp(base, 1)), 'BACBAC');
  assert.equal(names(r.renameHost(r.swap(base, 0, 1), 0, 'Z')), names(r.swap(base, 0, 1)).replaceAll('C', 'Z'));
  assert.throws(() => r.addHost(base, 'a'));
});
test('bad files are refused', () => {
  assert.throws(() => r.normalize({ start: '2026-02-30', everyWeeks: 1, hosts: ['A'] }));
  assert.throws(() => r.normalize({ start: '2026-02-20', everyWeeks: 1, hosts: [] }));
});
