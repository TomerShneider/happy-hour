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
test('pairs vary, and nobody hosts two weeks in a row', () => {
  for (const spec of ['m1 e1 m2 e2 m3 e3 m4 e4 m5 m6', 'm1 m2 m3 m4 m5 m6 m7 m8 e1 e2', 'm1 m2 m3 m4 m5 m6 m7 e1 e2 e3']) {
    let s = make(spec);
    const pairs = new Set();
    let last = [];
    for (let w = 0; w < 120; w++) {
      s = next(roll2(s));
      const h = s.history.at(-1).hosts.map((x) => x.name).sort();
      if (h.length > 1) pairs.add(h.join('+'));
      assert.ok(!h.some((x) => last.includes(x)), `${spec} week ${w}`);
      last = h;
    }
    const m = spec.match(/m/g).length;
    assert.ok(pairs.size >= m, `${spec}: only ${pairs.size} pairs`);
  }
});
test('away people are left out until they are back, then catch up without back-to-back weeks', () => {
  let s = roll2(make('e1 e2 e3 e4'));
  s = r.setAway(s, id(s, 'e1'), '2027-01-31');
  assert.equal(show(s), 'e2 e3');
  for (let w = 0; w < 30; w++) {
    s = next(roll2(s));
    const h = s.history.at(-1);
    if (h.date <= '2027-01-31') assert.notEqual(h.hosts[0].name, 'e1');
    if (w) assert.notEqual(h.hosts[0].name, s.history.at(-2).hosts[0].name);
  }
  assert.ok(spread(s) <= 1);
  const m = roll2(make('m1 m2 m3 e1'));
  assert.equal(show(r.setAway(m, id(m, 'm1'), '2026-12-31')), 'm2+m3 e1');
});
test('giving a turn away puts the original person back in front', () => {
  const s = roll2(make('e1 e2 e3 e4'));
  assert.equal(show(r.replace(s, 0, id(s, 'e1'), id(s, 'e3'))), 'e3 e1');
  assert.equal(show(r.replace(s, 0, id(s, 'e1'), id(s, 'e2'))), 'e2 e1');
  const later = r.replace(s, 1, id(s, 'e2'), id(s, 'e4'));
  assert.equal(show(r.replace(later, 0, id(s, 'e1'), id(s, 'e3'))), 'e3 e4');
});
test('the forecast matches what rolling later gives', () => {
  let s = roll2(make('m1 e1 m2 e2 m3 e3'));
  const f = r.forecast(s, r.slotDate(s, 5));
  for (const w of f) { s = roll2(next(s)); assert.deepEqual(s.plan[1].hosts, w.hosts); }
});
test('pairs from before the app are avoided but do not count as turns', () => {
  const s = make('m1 m2 m3 m4');
  s.pastPairs = [[id(s, 'm1'), id(s, 'm2')]];
  assert.equal(show(roll2(s)), 'm1+m3 m2+m4');
  assert.deepEqual(counts(s), [0, 0, 0, 0]);
  assert.deepEqual(r.load(s).pastPairs, s.pastPairs);
});

const uniq = (s) => s.plan.every((w) => new Set(w.hosts).size === w.hosts.length);
const diff = (a, b) => show(a).split(' ').filter((x, i) => x !== show(b).split(' ')[i]).length;
test('locking a month matches the forecast and locks it', () => {
  const s = make('m1 e1 m2 e2 m3 e3 m4 e4');
  const f = r.forecast(s, '2027-01-31').map((w) => w.hosts);
  const c = r.lock(s, '2027-01-31');
  assert.deepEqual(c.plan.map((w) => w.hosts), f);
  assert.equal(c.plan.length, 5);
  assert.ok(c.plan.every((w) => w.locked));
  const open = r.unlock(c, '2027-01-01');
  assert.equal(open.plan.length, 2);
  assert.deepEqual(open.plan.map((w) => !!w.locked), [true, false]);
});
test('in a locked plan, changes touch as few weeks as possible', () => {
  const c = r.lock(make('m1 e1 m2 e2 m3 e3 m4 e4 e5 e6 e7 m5 m6'), '2027-01-31');
  const [a] = c.plan[0].hosts;
  const away = r.setAway(c, a, '2026-12-31');
  assert.equal(diff(c, away), 1);
  assert.ok(uniq(away) && !away.plan[0].hosts.includes(a));
  assert.equal(diff(c, r.removePerson(c, a)), 1);
  for (let i = 0; i < c.plan.length; i++) for (const id0 of c.plan[i].hosts) {
    for (const o of r.postponeOptions(c, i, id0)) {
      const p = r.postpone(c, i, id0, o.weeks);
      assert.ok(diff(c, p) <= 2 && uniq(p) && !p.plan[i].hosts.includes(id0));
      if (o.swapWith) assert.ok(p.plan[i + o.weeks].hosts.includes(id0));
    }
    for (const q of r.replacements(c, i, id0)) { const p = r.replace(c, i, id0, q.id); assert.ok(uniq(p) && diff(c, p) <= 2); }
  }
});
test('cancelling a locked week moves the rest back, and undoing it restores them', () => {
  const c = r.lock(make('e1 e2 e3 e4 e5 e6'), '2027-01-31');
  const off = r.callOff(c, 1);
  assert.equal(show(off), 'e1 off e2 e3 e4');
  assert.equal(show(r.putBack(off, 1)), show(c));
});
test('blocked dates are skipped and nobody loses their turn', () => {
  let s = r.block(make('e1 e2 e3'), '2027-01-14', true);
  assert.deepEqual(r.forecast(s, '2027-01-21').map((w) => w.status), ['expected', 'expected', 'off', 'expected']);
  s = r.lock(s, '2027-01-21');
  assert.equal(show(s), 'e1 e2 off e3');
  assert.equal(show(r.roll(r.block(make('e1 e2'), '2026-12-31', true))), 'off e1');
  const past = r.settle(s, '2027-01-22');
  assert.deepEqual(r.calendar(past, '2027-01-28').map((w) => w.status), ['check', 'check', 'off', 'check', 'expected']);
});
test('hosts chosen by hand months ahead are respected and turns stay even', () => {
  let s = make('e1 e2 e3 e4 e5');
  s = r.choose(s, '2027-01-14', [id(s, 'e1')]);
  assert.equal(r.forecast(s, '2027-01-28').map((w) => r.person(s, w.hosts[0]).name).join(' '), 'e2 e3 e1 e4 e5');
  for (let w = 0; w < 30; w++) { s = next(roll2(s)); }
  assert.ok(spread(s) <= 1);
  assert.throws(() => r.choose(s, '2027-08-05', []));
});
test('correcting the past updates the turn counts', () => {
  let s = next(roll2(make('e1 e2 e3')));
  s = r.setPast(s, '2026-12-31', [id(s, 'e3')]);
  assert.deepEqual(counts(s), [0, 0, 1]);
  s = r.setPast(s, '2026-12-31', []);
  assert.deepEqual(counts(s), [0, 0, 0]);
  assert.equal(r.calendar(s, s.start)[0].status, 'off');
  const missed = r.settle(make('e1 e2'), '2027-01-01');
  assert.equal(r.calendar(missed, missed.start)[0].status, 'missed');
});
test('turns stay even with everything mixed in for four years', () => {
  let seed = 11; const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  let s = make('m1 e1 m2 e2 m3 e3 m4 e4 m5 m6 e5');
  for (let w = 0; w < 200; w++) {
    if (w % 4 === 0) s = r.lock(s, r.slotDate(s, 3));
    if (rnd(8) === 0) s = r.callOff(s, rnd(s.plan.length));
    if (rnd(8) === 0) { const i = rnd(s.plan.length); const h = s.plan[i].hosts[0]; const o = h && r.postponeOptions(s, i, h); if (o?.length) s = r.postpone(s, i, h, o[rnd(o.length)].weeks); }
    if (rnd(10) === 0) s = r.block(s, r.slotDate(s, s.plan.length + 2), true);
    s = r.load(JSON.parse(JSON.stringify(s)));
    assert.ok(uniq(s));
    s = next(s.plan.length ? s : r.roll(s));
    assert.ok(spread(s) <= 4, String(counts(s)));
  }
});
test('someone set for a date just after their expected turn does not also get the earlier one', () => {
  let s = make('e1 e2 e3 e4 e5 e6');
  s = r.choose(s, '2027-02-18', [id(s, 'e6')]); // week 8; the normal turn would be week 6
  const f = r.forecast(s, '2027-02-18').map((w) => r.person(s, w.hosts[0]).name);
  assert.equal(f.join(' '), 'e1 e2 e3 e4 e5 e1 e2 e6');
});

const SP = (kind, counts = true) => ({ kind, label: kind, counts });
const names2 = (s, until) => r.calendar(s, until).filter((w) => w.date >= s.start).map((w) => w.names.join('+') || 'off').join(' ');
test('a special HH goes in front, everyone planned moves back, and it counts as the turn', () => {
  for (const lock of [false, true]) {
    let s = make('e1 e2 e3 e4 e5');
    s = lock ? r.lock(s, '2027-01-14') : roll2(s);
    const sp = r.addSpecial(s, '2026-12-31', [id(s, 'e4')], SP('birthday'));
    assert.equal(names2(sp, '2027-02-04'), 'e4 e1 e2 e3 e5 e4', `lock ${lock}`);
    assert.equal(names2(r.cancelSpecial(sp, '2026-12-31'), '2027-01-28'), names2(s, '2027-01-28'));
    const extra = r.addSpecial(s, '2026-12-31', [id(s, 'e4')], SP('birthday', false));
    assert.equal(names2(extra, '2027-02-04'), 'e4 e1 e2 e3 e4 e5');
    const after = r.settle(extra, '2027-01-01');
    assert.equal(r.hosted(after, id(s, 'e4')), 0);
    assert.equal(after.history[0].special.label, 'birthday');
  }
});
test('became extra: hosts alone from the event on', () => {
  for (const lock of [false, true]) {
    let s = make('m1 m2 m3 m4 m5 e1');
    s = lock ? r.lock(s, '2027-01-14') : roll2(s);
    s = r.addSpecial(s, '2027-01-07', [id(s, 'm3')], SP('extra'));
    for (const w of r.calendar(s, '2027-06-30').slice(2)) if (w.hosts.includes(id(s, 'm3'))) assert.equal(w.hosts.length, 1);
    assert.equal(r.person(s, id(s, 'm3')).type, 'mandatory');
    s = r.settle(r.load(s), '2027-01-08');
    assert.equal(r.person(s, id(s, 'm3')).type, 'extra');
  }
});
test('farewell: last HH, then off the list, with the past kept', () => {
  for (const [lock, date] of [[false, '2027-01-07'], [true, '2027-01-07'], [false, '2027-02-04']]) {
    let s = make('m1 m2 m3 m4 e1 e2');
    s = lock ? r.lock(s, '2027-01-28') : roll2(s);
    const m4 = id(s, 'm4');
    s = r.addSpecial(s, date, [m4], SP('farewell'));
    assert.ok(r.calendar(s, '2027-06-30').every((w) => w.date <= date || !w.hosts.includes(m4)));
    for (let w = 0; w < 7; w++) s = next(roll2(s));
    assert.equal(r.person(s, m4), undefined);
    assert.ok(s.history.some((h) => h.date === date && h.hosts[0].name === 'm4'));
  }
});
test('special HHs months ahead, on cancelled dates, and when the person drops out', () => {
  let s = roll2(make('m1 m2 m3 m4 e1 e2 e3'));
  s = r.addSpecial(s, '2027-01-21', [id(s, 'e3'), id(s, 'm4')], SP('birthday'));
  assert.equal(r.calendar(s, '2027-01-21').at(-1).special.label, 'birthday');
  const c = r.lock(s, '2027-01-31');
  assert.ok(c.plan[3].special);
  assert.ok(r.unlock(c, '2027-01-01').dates['2027-01-21'].special);
  assert.deepEqual(r.setAway(c, id(s, 'e3'), '2027-01-25').plan[3].hosts, [id(s, 'm4')]);
  let gone = r.removePerson(r.removePerson(c, id(s, 'e3')), id(s, 'm4'));
  assert.ok(!gone.plan[3].special && gone.plan[3].hosts.length && uniq(gone));
  const off = r.callOff(c, 0);
  assert.ok(r.addSpecial(off, '2026-12-31', [id(s, 'e1')], SP('birthday')).plan[0].special);
  assert.throws(() => r.addSpecial(r.setAway(s, id(s, 'e1'), '2027-03-01'), '2027-01-07', [id(s, 'e1')], SP('birthday')));
});
test('turns stay even over years with random special HHs', () => {
  let seed = 5; const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  let s = make('m1 e1 m2 e2 m3 e3 m4 e4 m5 m6 e5');
  for (let w = 0; w < 200; w++) {
    if (w % 5 === 0) s = r.lock(s, r.slotDate(s, 3));
    if (rnd(6) === 0) s = r.addSpecial(s, r.slotDate(s, rnd(8)), [s.people[rnd(s.people.length)].id], SP('birthday'));
    if (rnd(12) === 0) s = r.callOff(roll2(s), rnd(2));
    if (rnd(20) === 0) s = r.cancelSpecial(s, r.slotDate(s, rnd(3)));
    s = r.load(JSON.parse(JSON.stringify(s)));
    assert.ok(uniq(s) && s.plan.every((x) => x.off || x.hosts.length));
    s = next(roll2(s));
    assert.ok(spread(s) <= 4, String(counts(s)));
  }
  for (let w = 0; w < 25; w++) s = next(roll2(s));
  assert.ok(spread(s) <= 1, String(counts(s)));
});
test('setting someone without an occasion pushes the rest back a week and counts', () => {
  for (const start of [make('m1 m2 e1 e2 e3'), roll2(make('m1 m2 e1 e2 e3')), r.lock(make('m1 m2 e1 e2 e3'), '2027-01-21')]) {
    let s = r.addSpecial(start, '2026-12-31', [id(start, 'e2')], { kind: 'set', label: '', counts: true });
    assert.equal(names2(s, '2027-01-21'), 'e2 m1+m2 e1 e3');
    assert.ok(s.plan[0].special);
    s = r.settle(r.load(JSON.parse(JSON.stringify(s))), '2027-01-01');
    assert.equal(r.hosted(s, id(s, 'e2')), 1);
  }
});
test('asks about each past HH; yes, someone else and no all keep the line right', () => {
  const s = r.settle(roll2(make('m1 m2 e1 e2 e3 e4')), '2027-01-01');
  assert.deepEqual(r.toCheck(s).map((h) => h.date), ['2026-12-31']);
  const yes = r.confirmPast(s, '2026-12-31');
  assert.equal(r.toCheck(yes).length, 0);
  assert.deepEqual(counts(yes), counts(s));
  // It didn't happen: they get no turn and are next after the week already rolled.
  const no = r.setPast(s, '2026-12-31', []);
  assert.equal(r.toCheck(no).length, 0);
  assert.deepEqual(counts(no), [0, 0, 0, 0, 0, 0]);
  assert.equal(names2(no, '2027-01-21'), 'e1 m1+m2 e2');
  // Someone else did it: they get the turn, and the others are next.
  const other = r.setPast(s, '2026-12-31', [id(s, 'e3')]);
  assert.equal(names2(other, '2027-01-28'), 'e1 m1+m2 e2 e4');
  assert.equal(r.hosted(other, id(s, 'e3')), 1);
  // One of the pair was replaced.
  const half = r.setPast(s, '2026-12-31', [id(s, 'm1'), id(s, 'e4')]);
  assert.deepEqual([r.hosted(half, id(s, 'm1')), r.hosted(half, id(s, 'm2'))], [1, 0]);
  assert.deepEqual(r.toCheck(r.load({ ...s, history: s.history.map(({ check, ...h }) => h) })), []);
});
test('confirming a person belongs to their date, survives rolling, and lapses when the date changes', () => {
  let s = roll2(make('m1 m2 e1 e2 e3'));
  const e1 = id(s, 'e1');
  s = r.setTold(s, '2027-01-07', e1, true);
  s = r.setTold(s, '2027-01-14', id(s, 'e2'), true); // not decided yet
  const on = (x, d) => r.calendar(x, d).find((w) => w.date === d).told;
  assert.deepEqual(on(s, '2027-01-07'), [e1]);
  // Time passing and rolling don't touch it.
  const later = r.roll(r.settle(s, '2027-01-01'));
  assert.deepEqual(on(later, '2027-01-14'), [id(s, 'e2')]);
  assert.equal(r.toldMoved(s, later).moved.length, 0);
  // Pushing everyone back does, and says who to tell and when their new date is.
  const pushed = r.addSpecial(s, '2026-12-31', [id(s, 'e3')], { kind: 'set', label: '', counts: true });
  const { state, moved } = r.toldMoved(s, pushed);
  assert.deepEqual(moved, [{ id: e1, date: '2027-01-07', next: '2027-01-14' }, { id: id(s, 'e2'), date: '2027-01-14', next: '2027-01-21' }]);
  assert.ok(!state.dates['2027-01-07'] && !state.dates['2027-01-14']);
  assert.deepEqual(r.load(JSON.parse(JSON.stringify(s))), s);
  assert.deepEqual(on(r.setTold(s, '2027-01-07', e1, false), '2027-01-07'), []);
  assert.equal(r.toldMoved(s, r.removePerson(s, e1)).moved.some((m) => m.id === e1), false);
});
