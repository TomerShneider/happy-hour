import test from 'node:test';
import assert from 'node:assert/strict';
import * as r from './rota.js';

const T0 = '2026-12-27';
// A random starting order, for tests that should hold whatever the order is.
const shuffle = (state, random = Math.random) => {
  const s = structuredClone(state);
  const orders = s.people.map((p) => [random(), p.order]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  s.people.forEach((p, i) => { p.order = orders[i]; });
  return s;
};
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
    s = shuffle(s);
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
test('strictly fair: everyone goes once per cycle, always whoever has waited longest', () => {
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let m = 0; m <= 12; m++) for (const e of [0, 1, 4, 9]) {
    if (m + e < 4) continue;
    // Everyone has a different, unrelated past: some long ago, some recent, some many times.
    let s = make([...Array(m).keys()].map((i) => `m${i}`).concat([...Array(e).keys()].map((i) => `e${i}`)).join(' '));
    s.people.forEach((p) => { delete p.joined; });
    for (let w = 1; w <= 40; w++) if (rnd() < 0.8) s = r.setPast(s, r.slotDate(s, -w), [s.people[Math.floor(rnd() * s.people.length)].id]);
    for (let w = 0; w < 60; w++) {
      s = roll2(s);
      const hosts = s.plan[0].hosts.map((x) => r.person(s, x));
      const n = (p) => p.base + r.hosted(s, p.id);
      const least = Math.min(...s.people.map(n));
      const why = `m${m} e${e} week ${w}`;
      const prev = s.history.filter((h) => h.date === r.slotDate(s, -1)).flatMap((h) => h.hosts.map((x) => x.id));
      const could = s.people.filter((p) => !prev.includes(p.id));
      // The first host is on the lowest turn of the cycle, and nobody of that type has waited longer.
      if (could.some((p) => n(p) === least)) assert.equal(n(hosts[0]), least, why);
      for (const p of could) if (!hosts.includes(p) && p.type === hosts[0].type && n(p) === n(hosts[0])) assert.ok(r.lastHH(s, p) >= r.lastHH(s, hosts.at(-1)) || n(hosts.at(-1)) > n(p), `${why}: ${p.name} waited longer`);
      s = next(s);
      assert.ok(spread(s) <= 1, `${why}: ${counts(s)}`);
    }
  }
});
test('how many HHs someone did before does not matter, only when the last one was', () => {
  let s = make('m1 m2 m3 m4 e1 e2');
  s.people.forEach((p) => { delete p.joined; });
  const put = (date, ...n) => { s = r.setPast(s, date, n.map((x) => id(s, x))); };
  // m1 did many, long ago. m2 is new and did one, recently.
  for (const d of ['2026-08-06', '2026-08-13', '2026-08-20']) put(d, 'm1');
  put('2026-10-22', 'm3', 'm4'); put('2026-11-05', 'e1'); put('2026-11-12', 'e2'); put('2026-12-03', 'm2');
  assert.equal(names2(s, '2027-01-28').split(' ').slice(0, 5).join(' '), 'm1+m3 m4+m2 e1 e2 m1+m3');
  // Filling in or correcting a past date moves that person right away.
  const later = r.setPast(s, '2026-12-10', [id(s, 'm1')]);
  assert.equal(names2(later, '2027-01-21'), 'm3+m4 e1 e2 m2+m1');
  // Someone with nothing on record has waited longest; someone who just joined goes last.
  const joined = r.addPerson(s, 'e3', 'extra');
  assert.equal(names2(joined, '2027-01-28'), 'm1+m3 m4+m2 e1 e2 e3');
});
test('data from the older app starts a fresh cycle in the right order and keeps what was agreed', () => {
  let s = make('m1 m2 e1 e2 e3 e4');
  s = r.setPast(s, '2026-12-17', [id(s, 'e1')]);
  s = r.setPast(s, '2026-12-24', [id(s, 'e2')]);
  s = TOLD(roll2(s), '2027-01-07', roll2(s).plan[1].hosts.map((x) => r.person(s, x).name)[0]);
  const agreed = s.plan[1].hosts;
  delete s.cycleFrom;
  s.people.forEach((p, i) => { delete p.joined; p.base = i; });
  s.history.forEach((h) => { h.uncounted = true; });
  const x = r.settle(r.load(s), '2026-12-27');
  assert.equal(x.cycleFrom, '2026-12-31');
  assert.deepEqual(x.plan[1].hosts, agreed);
  assert.ok(x.people.every((p) => p.base === 0) && x.history.every((h) => !h.uncounted));
  assert.deepEqual(r.settle(x, '2026-12-27'), x, 'only once');
  assert.equal(names2(x, '2027-01-28').split(' ').at(-1), 'e2');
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
const TOLD = (s, date, ...names) => names.reduce((x, n) => r.setTold(x, date, id(x, n), true), s);
const on = (s, date) => { const w = r.calendar(s, date).find((x) => x.date === date); return `${w.names.join('+')}:${w.told.length}`; };
test('a confirmed HH keeps its people and date through every other change', () => {
  const base = roll2(make('m1 m2 e1 e2 e3 m3 m4 e4 e5'));
  // One decided week and one that isn't decided yet, both confirmed.
  const far = '2027-01-21';
  const who = r.calendar(base, far).at(-1).names;
  const s = TOLD(TOLD(base, '2027-01-07', 'e1'), far, who[0]);
  const same = (x, why) => { assert.equal(on(x, '2027-01-07'), 'e1:1', why); assert.equal(on(x, far), `${who.join('+')}:1`, why); assert.equal(r.toldMoved(s, x).moved.length, 0, why); };
  const spare = 'e5';
  same(s, 'nothing');
  same(r.addSpecial(s, '2026-12-31', [id(s, spare)], { kind: 'set', label: '', counts: true }), 'set someone');
  same(r.callOff(s, 0), 'no HH');
  same(r.putBack(r.callOff(s, 0), 0), 'put back');
  same(shuffle(s, () => 0.3), 'shuffle');
  same(r.addPerson(s, 'new', 'extra'), 'add');
  same(r.removePerson(s, id(s, spare)), 'remove someone else');
  same(r.postpone(s, 0, id(s, 'm1'), 2), 'postpone');
  same(r.block(s, '2027-01-14', true), 'block a date between');
  same(r.lock(s, '2027-01-31'), 'lock');
  same(r.unlock(r.lock(s, '2027-01-31'), '2027-01-01'), 'unlock');
  same(r.callOff(r.lock(s, '2027-01-31'), 0), 'no HH in a locked month');
  same(r.load(JSON.parse(JSON.stringify(s))), 'reload');
  // Rolling and time passing.
  const later = r.roll(r.settle(s, '2027-01-08'));
  assert.equal(on(later, far), `${who.join('+')}:1`);
});
test('changing the HH day keeps confirmations, hand-set hosts, specials, notes and cancelled dates', () => {
  let s = roll2(make('m1 m2 e1 e2 e3 e4 e5 e6'));
  s = TOLD(s, '2027-01-07', 'e1');
  s = TOLD(s, '2027-01-14', 'e2');
  s = r.addSpecial(s, '2027-01-28', [id(s, 'e6')], { kind: 'farewell', label: 'Farewell', counts: true });
  s = r.setNote(r.block(s, '2027-02-04', true), '2027-01-14', 'Pizza');
  const view = (x) => r.calendar(x, r.slotDate(x, 6)).filter((w) => w.date >= x.start).map((w) => [w.names.join('+'), w.told.length, w.status, w.note, w.special?.label ?? '']);
  for (const start of ['2026-12-30', '2027-01-01', '2027-01-06']) {
    const x = r.reschedule(s, { start });
    assert.deepEqual(view(x), view(s), start);
    assert.equal(r.person(x, id(x, 'e6')).leaves, r.slotDate(x, 4));
    assert.deepEqual(r.reschedule(x, { start: s.start }), s, 'and back');
  }
  assert.deepEqual(view(r.reschedule(s, { everyWeeks: 2 })), view(s));
});
test('dates left behind by the old way of changing the day are picked up again', () => {
  let s = r.addSpecial(roll2(make('e1 e2 e3 e4 e5')), '2027-01-21', [id(make('e1 e2 e3 e4 e5'), 'e5')], { kind: 'birthday', label: 'Birthday', counts: true });
  s = r.setNote(s, '2027-01-28', 'Pizza');
  const x = r.settle({ ...s, start: '2026-12-30' }, '2026-12-30');
  assert.equal(r.calendar(x, '2027-01-20').at(-1).special.label, 'Birthday');
  assert.equal(r.calendar(x, '2027-01-27').at(-1).note, 'Pizza');
});
test('changing a confirmed HH itself still works, and says who to tell', () => {
  const s = TOLD(roll2(make('m1 m2 e1 e2 e3 m3 m4')), '2027-01-07', 'e1');
  const set = r.toldMoved(s, r.addSpecial(s, '2027-01-07', [id(s, 'e3')], { kind: 'set', label: '', counts: true }));
  assert.deepEqual(set.moved, [{ id: id(s, 'e1'), date: '2027-01-07', next: '2027-01-14' }]);
  assert.ok(!set.state.dates['2027-01-07']?.told);
  const moved = r.toldMoved(s, r.postpone(s, 1, id(s, 'e1'), 1)).moved;
  assert.deepEqual([moved[0].id, moved[0].next], [id(s, 'e1'), '2027-01-14']);
  // Moving the confirmed person up to this week replaces their later date.
  const up = r.toldMoved(s, r.addSpecial(s, '2026-12-31', [id(s, 'e1')], { kind: 'set', label: '', counts: true }));
  assert.equal(up.moved[0].next, '2026-12-31');
  assert.ok(!r.calendar(up.state, '2027-01-28').some((w) => w.date > '2026-12-31' && w.hosts.includes(id(s, 'e1'))));
  // Half of a pair drops out: the confirmed half stays.
  const pair = TOLD(roll2(make('m1 m2 m3 m4 e1')), '2026-12-31', 'm1');
  const half = r.postpone(pair, 0, id(pair, 'm2'), 1);
  assert.ok(half.plan[0].hosts.includes(id(pair, 'm1')) && half.plan[0].hosts.length === 2);
  // Taking a confirmation back frees the date again.
  const free = r.setTold(TOLD(s, '2027-01-21', r.calendar(s, '2027-01-21').at(-1).names[0]), '2027-01-21', r.calendar(s, '2027-01-21').at(-1).hosts[0], false);
  assert.ok(!free.dates['2027-01-21']);
});
test('years of random changes with confirmations: confirmed dates never move by themselves', () => {
  let seed = 23; const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  let s = make('m1 e1 m2 e2 m3 e3 m4 e4 m5 m6 e5');
  for (let w = 0; w < 200; w++) {
    s = roll2(s);
    if (w % 6 === 0) s = r.lock(s, r.slotDate(s, 3));
    const d = r.slotDate(s, rnd(6));
    const c = r.calendar(s, d).find((x) => x.date === d);
    if (c.hosts.length) s = r.setTold(s, d, c.hosts[0], true);
    const act = rnd(5);
    const free = [0, 1].filter((i) => !s.dates[r.slotDate(s, i)]?.told && !s.plan[i].special);
    let n = s;
    if (act === 0 && free.length) n = r.callOff(s, free[0]);
    if (act === 1) n = shuffle(s);
    if (act === 2 && free.length) {
      const busy = Object.values(s.dates).flatMap((x) => x.told ?? []);
      const p = s.people.find((x) => !busy.includes(x.id));
      if (p) n = r.addSpecial(s, r.slotDate(s, free[0]), [p.id], SP('birthday'));
    }
    if (act === 3) n = r.reschedule(r.reschedule(s, { start: r.toISO(r.dayNumber(s.start) + 1) }), { start: s.start });
    const { moved, state } = r.toldMoved(s, n);
    assert.equal(moved.length, 0, `week ${w}, change ${act}`);
    s = next(r.load(JSON.parse(JSON.stringify(state))));
    assert.ok(uniq(s) && spread(s) <= 4, `week ${w}: ${counts(s)}`);
  }
});
test('a song belongs to its HH, keeps its lines, and moves with the HH day', () => {
  let s = roll2(make('e1 e2 e3'));
  s = r.setSong(s, '2027-01-07', '\n line one\r\nline two\n\nline four \n');
  assert.equal(s.dates['2027-01-07'].song, 'line one\nline two\n\nline four');
  const song = (x, d) => r.calendar(x, d).find((w) => w.date === d).song;
  assert.equal(song(r.reschedule(s, { start: '2026-12-30' }), '2027-01-06').split('\n').length, 4);
  assert.ok(song(r.settle(s, '2027-01-09'), '2027-01-07'), 'still there afterwards');
  assert.ok(song(r.load(JSON.parse(JSON.stringify(s))), '2027-01-07'));
  assert.ok(!r.setSong(s, '2027-01-07', '  ').dates['2027-01-07']);
});
test('older weeks can be filled in, also with people who left', () => {
  let s = roll2(make('m1 m2 m3 m4 e1 e2 e3'));
  assert.deepEqual(r.emptyPast(s, '2026-12-01', '2026-12-31').map((w) => w.date), ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24']);
  s = r.setPast(s, '2026-12-24', [id(s, 'e2')]);
  s = r.setPast(s, '2026-12-17', [id(s, 'm1'), 'Someone Gone']);
  s = r.setPast(s, '2026-12-08', [id(s, 'e1')]); // a Tuesday
  s = r.load(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(counts(s), [0, 0, 0, 0, 0, 0, 0], 'the cycle starts later');
  assert.deepEqual(r.calendar(s, s.start).filter((w) => w.date < s.start).map((w) => w.names.join('+')), ['e1', 'm1+Someone Gone', 'e2']);
  assert.deepEqual(r.emptyPast(s, '2026-12-01', '2026-12-31').map((w) => w.date), ['2026-12-03'], 'a filled week is not offered again');
  assert.equal(r.clearPast(s, '2026-12-24').history.length, 2);
  assert.ok(r.settle(s, '2027-02-01').history.length === 5);
});
test('setting people for a later date moves their turn instead of adding a second one', () => {
  const far = '2027-01-28';
  const has = (s, n) => r.calendar(s, '2027-02-11').filter((w) => w.date >= s.start && w.names.includes(n)).map((w) => w.date);
  const list = 'm1 m2 e1 m3 m4 e2 e3 e4 m5 m6 e5';
  // Postponed earlier, so they were first in line for the second week.
  let p = r.postpone(r.roll(make(list)), 0, id(make(list), 'm1'), 2);
  assert.ok(has(p, 'm1')[0] < far);
  p = r.choose(p, far, [id(p, 'm1'), id(p, 'm2')]);
  assert.deepEqual([has(p, 'm1'), has(p, 'm2')], [[far], [far]]);
  // Already decided, locked or not.
  for (const lock of [true, false]) {
    const s = r.lock(make(list), '2027-01-14');
    if (!lock) s.plan.forEach((w) => { w.locked = false; });
    const c = r.choose(s, far, [id(s, 'm3'), id(s, 'm4')]);
    assert.deepEqual([has(c, 'm3'), has(c, 'm4')], [[far], [far]], `lock ${lock}`);
    assert.ok(c.plan.every((w) => w.hosts.length) && uniq(c));
    // Only one of the pair moves: the other stays and gets a new partner.
    const one = r.choose(s, far, [id(s, 'm3')]);
    const w = one.plan.find((x) => x.hosts.includes(id(s, 'm4')));
    assert.ok(w && w.hosts.length === 2 && !w.hosts.includes(id(s, 'm3')), `lock ${lock}`);
  }
  // Set by hand twice: the last one wins. A confirmed date stays.
  const s = roll2(make(list));
  const twice = r.choose(r.choose(s, '2027-01-21', [id(s, 'e4')]), far, [id(s, 'e4')]);
  assert.deepEqual(has(twice, 'e4'), [far]);
  const firm = r.choose(TOLD(r.choose(s, '2027-01-21', [id(s, 'e4')]), '2027-01-21', 'e4'), far, [id(s, 'e4')]);
  assert.deepEqual(has(firm, 'e4'), ['2027-01-21', far]);
  assert.deepEqual(r.otherTurns(firm, far, [id(s, 'e4')]), ['2027-01-21']);
  // The same for a special HH.
  assert.deepEqual(has(r.addSpecial(r.lock(make(list), '2027-01-14'), far, [id(s, 'e1')], SP('birthday')), 'e1'), [far]);
});
test('after any mix of changes, setting someone never leaves them with a second unconfirmed turn', () => {
  let seed = 31; const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  for (let k = 0; k < 1500; k++) {
    let s = shuffle(make('m1 e1 m2 e2 m3 e3 m4 e4 m5 m6 e5 e6'), () => rnd(1000) / 1000);
    for (let w = rnd(4); w > 0; w--) s = next(roll2(s));
    for (let c = 0; c < 4; c++) {
      const act = rnd(4);
      s = act === 3 ? r.lock(s, r.slotDate(s, rnd(5))) : roll2(s);
      const i = rnd(s.plan.length);
      if (act === 0 && s.plan[i].hosts.length) { const o = r.postponeOptions(s, i, s.plan[i].hosts[0]); if (o.length) s = r.postpone(s, i, s.plan[i].hosts[0], o[rnd(o.length)].weeks); }
      if (act === 1) s = r.callOff(s, i);
    }
    const n = s.plan.length + 1 + rnd(3);
    const who = s.people[rnd(s.people.length)].id;
    const date = r.slotDate(s, n);
    const x = r.choose(s, date, [who]);
    const mine = r.calendar(x, r.slotDate(x, n)).filter((w) => w.date >= x.start && w.hosts.includes(who)).map((w) => w.date);
    assert.deepEqual(mine, [date], `case ${k}`);
    assert.ok(uniq(x));
  }
});
