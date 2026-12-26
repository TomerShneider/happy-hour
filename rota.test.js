import test from 'node:test';
import assert from 'node:assert/strict';
import * as r from './rota.js';

const T0 = '2026-12-27';
const make = (spec) => spec.split(' ').reduce((s, x) => r.addPerson(s, x, x[0] === 'm' ? 'mandatory' : 'extra'), r.create(T0));
const show = (s) => s.plan.map((w) => (w.off ? 'off' : w.hosts.map((id) => r.person(s, id).name).join('+'))).join(' ');
const id = (s, name) => s.people.find((p) => p.name === name).id;
const roll2 = (s) => r.roll(r.roll(s));
const next = (s) => r.settle(s, r.toISO(r.dayNumber(s.start) + 1));
const counts = (s) => s.people.map((p) => p.base + r.hosted(s, p.id));
const spread = (s) => Math.max(...counts(s)) - Math.min(...counts(s));

test('starts on the next Thursday; mandatory pair up, extra go alone', () => {
  const s = make('e1 m1 e2 m2');
  assert.equal(s.start, '2026-12-31');
  assert.equal(show(roll2(s)), 'e1 m1+m2');
});
test('everyone stays within one turn of everyone else, for any mix', () => {
  for (let m = 0; m <= 9; m++) for (let e = 0; e <= 9; e++) {
    if (m + e < 2) continue;
    let s = make([...Array(m).keys()].map((i) => `m${i}`).concat([...Array(e).keys()].map((i) => `e${i}`)).join(' '));
    s = r.shuffle(s);
    for (let w = 0; w < 80; w++) {
      s = next(roll2(s));
      const last = s.history.at(-1).hosts;
      assert.equal(last.length, last[0].name[0] === 'm' && m > 1 ? 2 : 1);
      assert.ok(spread(s) <= 1, `m${m} e${e} week ${w}: ${counts(s)}`);
    }
  }
});
test('postponed person returns exactly when asked', () => {
  const s = roll2(make('e1 e2 e3 e4'));
  assert.equal(show(r.postpone(s, 0, id(s, 'e1'), 1)), 'e2 e1');
  const two = r.postpone(s, 0, id(s, 'e1'), 2);
  assert.equal(show(two), 'e2 e3');
  assert.equal(show(r.roll(next(two))), 'e3 e1');
});
test('postponing half a pair keeps the partner, even when the postponed one was pulled ahead', () => {
  const s = roll2(make('m1 e1 m2 m3 m4'));
  assert.equal(show(s), 'm1+m2 e1');
  assert.equal(show(r.postpone(s, 0, id(s, 'm2'), 1)), 'm1+m3 m2+m4');
});
test('after heavy random postponing, turns even out within 10 weeks', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let s = make('m1 e1 m2 e2 m3 e3 m4 e4 m5'); let worst = 0;
  for (let w = 0; w < 400; w++) {
    s = roll2(s);
    if (rnd() < .4) { const h = s.plan[0].hosts; s = r.postpone(s, 0, h[Math.floor(rnd() * h.length)], 1 + Math.floor(rnd() * 3)); }
    s = next(s);
    worst = Math.max(worst, spread(s));
  }
  assert.ok(worst <= 5, `worst gap ${worst}`);
  for (let w = 0; w < 10; w++) s = next(roll2(s));
  assert.ok(spread(s) <= 1, String(counts(s)));
});
test('call off moves the hosts back a week', () => {
  const s = roll2(make('e1 e2 e3'));
  const off = r.callOff(s, 0);
  assert.equal(show(off), 'off e1');
  assert.equal(show(r.putBack(off, 0)), 'e1 e2');
});
test('adding leaves rolled weeks alone and a newcomer is not made to catch up', () => {
  let s = make('e1 e2');
  for (let w = 0; w < 10; w++) s = next(roll2(s));
  s = roll2(s);
  const before = show(s);
  s = r.addPerson(s, 'e3', 'extra');
  assert.equal(show(s), before);
  for (let w = 0; w < 9; w++) s = next(roll2(s));
  assert.ok(spread(s) <= 1);
  assert.throws(() => r.addPerson(s, ' E3 ', 'extra'));
});
test('removing or changing someone repairs the plan', () => {
  const s = roll2(make('m1 m2 e1 m3'));
  assert.equal(show(r.removePerson(s, id(s, 'm1'))), 'm2+m3 e1');
  assert.equal(show(r.editPerson(s, id(s, 'm1'), 'm1', 'extra')), 'm1 m2+m3');
  let one = roll2(make('e1'));
  one = r.removePerson(one, id(one, 'e1'));
  assert.equal(one.plan.length, 0);
});
test('weeks nobody rolled count for nobody; saved data survives a round trip', () => {
  const s = r.settle(make('e1 e2'), '2027-02-01');
  assert.equal(s.start, '2027-02-04');
  assert.equal(s.history.length, 0);
  assert.deepEqual(r.load(JSON.parse(JSON.stringify(s))), s);
  assert.throws(() => r.load({ version: 2, people: [{}] }));
});
test('the same list always gives the same result, and each week records why', () => {
  const s = make('m1 e1 m2 e2 m3');
  assert.deepEqual(roll2(s), roll2(s));
  const w = roll2(s).plan[1];
  assert.equal(w.line[0].id, w.hosts[0]);
  assert.deepEqual(w.line.map((x) => x.n), [0, 0, 0, 1, 1]);
});
