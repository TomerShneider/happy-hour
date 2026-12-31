// Who does HH. No DOM here, so it runs in Node tests too.
//
// Everyone has a turn count. The next host is whoever has the fewest turns, and
// among equals whoever has waited longest. Nobody hosts two weeks in a row if someone
// else can. Mandatory people host in pairs that vary, extra people host alone, and hosting counts as one turn per person either way.
// `plan` holds decided weeks from `start` onward. Once a date passes, it moves to `history`.
// A week is `locked` once its month is locked: later changes then touch as few weeks as possible.
// `dates` holds what is known about single dates: { off, missed, note, song, hosts }, where `hosts`
// is a choice made by hand for a week that isn't decided yet, and `told` lists who has been
// talked to and knows they host that date.
// A confirmed week is held: it keeps its hosts and date through every change to other weeks.
// `held` marks hosts that were fixed on an undecided date only because someone was confirmed.
// A special HH is a week with `special: { kind, label, counts }`. Kind 'set' is someone put there without an occasion. Kinds 'extra' and 'farewell'
// also set `becomesExtra` or `leaves` on the person, which take effect after that date.
const DAY = 864e5;
export const PLAN_AHEAD = 2;

export function dayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const n = m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / DAY : NaN;
  if (!Number.isFinite(n) || toISO(n) !== iso) throw new Error(`"${iso}" is not a valid date.`);
  return n;
}
export const toISO = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const todayISO = (d = new Date()) => toISO(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
export const slotDate = (s, i) => toISO(dayNumber(s.start) + i * s.everyWeeks * 7);

export function create(today) {
  const n = dayNumber(today);
  const weekday = new Date(n * DAY).getUTCDay();
  return { version: 2, start: toISO(n + ((4 - weekday + 7) % 7)), everyWeeks: 1, nextId: 1, people: [], plan: [], history: [], dates: {} };
}
const copy = (s) => JSON.parse(JSON.stringify(s));
export const person = (s, id) => s.people.find((p) => p.id === id);
// `uncounted` marks HHs filled in for weeks before the app: shown, but no part of the turns.
const counted = (w) => !w.uncounted && (!w.special || w.special.counts);
export const hosted = (s, id) => s.history.filter((h) => counted(h) && h.hosts.some((x) => x.id === id)).length;
export const typeAt = (p, date) => (p.becomesExtra && date > p.becomesExtra ? 'extra' : p.type);
const turns = (s, p) => p.base + hosted(s, p.id);
const topOrder = (s) => Math.max(0, ...s.people.map((p) => p.order));

// Moves past weeks to history, so plan[0] is the next HH (today still counts).
export function settle(state, today) {
  const s = copy(state);
  s.dates ??= {};
  for (const p of s.people) if (p.away && p.away < today) p.away = null;
  while (dayNumber(s.start) < dayNumber(today)) {
    const chosen = handPicked(s, s.start);
    const slot = s.plan.shift() ?? (blocked(s, s.start) ? { off: true } : chosen && { hosts: chosen, special: s.dates[s.start].special });
    if (slot?.off) mark(s, s.start, { off: true });
    else if (slot?.hosts.length) {
      s.history.push({ date: s.start, check: true, hosts: slot.hosts.map((id) => ({ id, name: person(s, id).name, order: person(s, id).order })), ...(slot.special && { special: slot.special }) });
      if (counted(slot)) for (const id of slot.hosts) {
        const p = person(s, id);
        p.order = topOrder(s) + 1;
        p.back = null;
      }
    } else if (s.people.length) mark(s, s.start, { missed: true });
    mark(s, s.start, { hosts: undefined, special: undefined, held: undefined });
    s.start = slotDate(s, 1);
  }
  for (const p of s.people) if (p.becomesExtra && p.becomesExtra < today) { p.type = 'extra'; p.becomesExtra = null; }
  const gone = s.people.filter((p) => p.leaves && p.leaves < today);
  return holdConfirmed(takeBlocked(gone.reduce((out, p) => removePerson(out, p.id), snapDates(s))));
}

const stepOf = (s) => s.everyWeeks * 7;
const onSchedule = (s, date) => (dayNumber(date) - dayNumber(s.start)) % stepOf(s) === 0;
// Dates left over from before the HH day was changed move to that week's HH.
function snapDates(s) {
  const week = (d) => Math.floor((dayNumber(d) + 4) / 7);
  for (const date of Object.keys(s.dates).filter((d) => d >= s.start && !onSchedule(s, d)).sort()) {
    const near = Math.round((dayNumber(date) - dayNumber(s.start)) / stepOf(s));
    const to = [near, near - 1, near + 1].filter((n) => n >= 0).map((n) => slotDate(s, n)).find((d) => week(d) === week(date));
    if (!to) continue;
    const old = { ...s.dates[date] };
    delete s.dates[date];
    const decided = planIndex(s, to) >= 0;
    const here = s.dates[to] ?? {};
    if (decided || here.hosts || here.off) { delete old.hosts; delete old.special; delete old.held; delete old.off; }
    mark(s, to, { ...old, ...here });
    if (old.special) for (const p of s.people) for (const k of ['leaves', 'becomesExtra']) if (p[k] === date) p[k] = to;
  }
  return s;
}
// Changes the HH day or how often it repeats. Everything known about a date moves along with
// its turn: the first HH stays the first, the second the second, and so on.
export function reschedule(state, { start = state.start, everyWeeks = state.everyWeeks }) {
  const s = copy(state);
  s.start = start;
  s.everyWeeks = everyWeeks;
  const to = (date) => (date && date >= state.start ? slotDate(s, Math.floor((dayNumber(date) - dayNumber(state.start)) / stepOf(state))) : date);
  s.dates = {};
  for (const [date, d] of Object.entries(state.dates)) s.dates[to(date)] = d;
  for (const p of s.people) for (const k of ['back', 'leaves', 'becomesExtra']) if (p[k]) p[k] = to(p[k]);
  return s;
}

// A decided week that someone on it has been told about.
const isHeld = (s, i) => !!s.plan[i]?.hosts.some((id) => s.dates?.[slotDate(s, i)]?.told?.includes(id));
// Decided weeks from `from` on that are free to move. `own` is the week being changed by hand.
const loose = (s, from, own = -1) => s.plan.filter((w, k) => k >= from && !w.off && !w.special && (k === own || !isHeld(s, k)));
// Fixes the hosts of undecided dates where someone was confirmed.
function holdConfirmed(s) {
  const open = Object.keys(s.dates).filter((d) => s.dates[d].told && !s.dates[d].hosts && !s.dates[d].off && d >= slotDate(s, s.plan.length)).sort();
  for (const date of open) {
    const w = forecast(s, date).at(-1);
    if (w?.date === date && w.hosts.some((id) => s.dates[date].told.includes(id))) mark(s, date, { hosts: w.hosts, held: true });
  }
  return s;
}

// Updates what is known about a date, and forgets the date once nothing is left.
function mark(s, date, change) {
  const next = { ...s.dates[date], ...change };
  for (const k of Object.keys(next)) if (!next[k]) delete next[k];
  if (Object.keys(next).length) s.dates[date] = next; else delete s.dates[date];
}
const blocked = (s, date) => !!s.dates?.[date]?.off;
function handPicked(s, date) {
  const ids = s.dates?.[date]?.hosts;
  return ids?.length && ids.every((id) => person(s, id) && available(person(s, id), date)) ? ids : null;
}
// Blocked dates and special HHs need no roll, so they take their place in the plan by themselves.
function takeBlocked(s) {
  while (s.plan.length < PLAN_AHEAD) {
    const date = slotDate(s, s.plan.length);
    if (blocked(s, date)) s.plan.push({ hosts: [], off: true });
    else if (s.dates?.[date]?.special && handPicked(s, date)) decide(s);
    else break;
  }
  return s;
}
// Weeks one full round takes.
const roundLength = (s) => Math.ceil(s.people.filter((p) => p.type === 'mandatory').length / 2) + s.people.filter((p) => p.type === 'extra').length;

// The line for week `i`, first in line first. Postponed people lead once they are back.
export const line = (s, i) => ranked(s, i).map((x) => x.p);
export const available = (p, date) => (!p.back || p.back <= date) && !(p.away && date <= p.away) && !(p.leaves && date > p.leaves);
function ranked(s, i) {
  const date = slotDate(s, i);
  const past = s.history.filter((h) => !h.uncounted).at(-1);
  const justHosted = i > 0 ? s.plan[i - 1].hosts : past?.date === slotDate(s, -1) ? past.hosts.map((x) => x.id) : [];
  const nextWeek = s.plan[i + 1]?.byHand || isHeld(s, i + 1) ? s.plan[i + 1].hosts : handPicked(s, slotDate(s, i + 1)) ?? [];
  // A turn already chosen by hand within the coming round counts as theirs for this round.
  const roundEnd = slotDate(s, i + roundLength(s));
  const ahead = [
    ...Object.keys(s.dates ?? {}).filter((d) => d > date && d <= roundEnd && counted(s.dates[d])).flatMap((d) => handPicked(s, d) ?? []),
    ...s.plan.filter((w, k) => k > i && (w.special ? w.special.counts : isHeld(s, k))).flatMap((w) => w.hosts),
  ];
  const before = s.plan.slice(0, i).flatMap((w) => (w.off || !counted(w) ? [] : w.hosts));
  return s.people
    .filter((p) => available(p, date) || (before.includes(p.id) && available({ ...p, back: null }, date)))
    .map((p) => {
      const at = before.lastIndexOf(p.id);
      return { p, type: typeAt(p, date), rest: ahead.includes(p.id) ? 2 : +(justHosted.includes(p.id) || nextWeek.includes(p.id)), due: !!p.back && at < 0 && !ahead.includes(p.id), n: turns(s, p) + [...before, ...ahead].filter((id) => id === p.id).length, order: ahead.includes(p.id) ? 2e9 : at < 0 ? p.order : 1e9 + at };
    })
    .sort((a, b) => a.rest - b.rest || b.due - a.due || a.n - b.n || a.order - b.order);
}

// How often two people have hosted together, counting planned weeks before `i`.
// `pastPairs` holds pairs from before the app. They affect pairing only, never turn counts.
function timesTogether(s, a, b, i) {
  const both = (ids) => ids.includes(a) && ids.includes(b);
  return (s.pastPairs ?? []).filter(both).length + s.history.filter((h) => !h.uncounted && both(h.hosts.map((x) => x.id))).length + s.plan.slice(0, i).filter((w) => both(w.hosts)).length;
}
// Weeks between week `i` and the last time this person hosted.
function weeksSince(s, id, i) {
  for (let k = i - 1; k >= 0; k--) if (s.plan[k].hosts.includes(id)) return i - k;
  const past = s.history.filter((h) => !h.uncounted && h.hosts.some((x) => x.id === id)).at(-1);
  return past ? (dayNumber(slotDate(s, i)) - dayNumber(past.date)) / (7 * s.everyWeeks) : Infinity;
}
// The partner has as few turns as anyone who could be one. Among the next few of
// those in line who have had a break of at least about half a round, it is whoever
// this person has hosted with least.
function partnerFor(s, i, ready, first) {
  const all = ready.filter((x) => x.type === 'mandatory' && x !== first);
  if (!all.length || all[0].due) return all[0];
  const level = all.filter((x) => x.n === all[0].n && x.rest === all[0].rest);
  const near = level.slice(0, Math.max(3, Math.ceil(level.length / 2))).filter((x, k) => k === 0 || weeksSince(s, x.p.id, i) >= roundLength(s) * 0.5);
  const together = near.map((x) => timesTogether(s, first.p.id, x.p.id, i));
  return near[together.indexOf(Math.min(...together))];
}

function pick(s, i, keep) {
  const ready = ranked(s, i);
  const first = keep ? ready.find((x) => x.p.id === keep.id) : ready[0];
  if (!first) return [];
  if (first.type === 'extra') return [first.p.id];
  const partner = partnerFor(s, i, ready, first);
  if (!keep) {
    // Finish the round with solo people before a partner has to take an additional turn.
    const solo = ready.find((x) => x.type === 'extra');
    const others = s.people.some((q) => typeAt(q, slotDate(s, i)) === 'mandatory' && q.id !== first.p.id);
    const partnerAhead = partner && !first.due && partner.n > first.n && solo?.n === first.n;
    // Or every possible partner is unavailable: a solo person goes and the pair waits.
    if (solo && (partnerAhead || (!partner && others))) return [solo.p.id];
  }
  return partner ? [first.p.id, partner.p.id] : [first.p.id];
}

// A rolled week, with the line as it stood, so the app can show why these people were picked.
function makeWeek(s, i, keep) {
  const date = slotDate(s, i);
  if (blocked(s, date)) return { hosts: [], off: true };
  const chosen = !keep && handPicked(s, date);
  if (chosen) return { hosts: [...chosen], byHand: true, kept: null, line: snapshot(s, i), ...(s.dates[date].special && { special: s.dates[date].special }) };
  return { hosts: pick(s, i, keep), kept: keep?.id ?? null, line: snapshot(s, i) };
}
const snapshot = (s, i) => ranked(s, i).map((x) => ({ id: x.p.id, n: x.n, due: x.due }));

// Redoes planned weeks. A later week set by hand stays if its people can still do it.
function refill(s, from, keep, redo = from) {
  for (let i = from; i < s.plan.length; i++) {
    const w = s.plan[i];
    if (w.off || w.special) continue;
    if (i !== redo && isHeld(s, i)) {
      const ok = (id) => person(s, id) && available(person(s, id), slotDate(s, i));
      if (w.hosts.every(ok)) continue;
      const stays = w.hosts.find((id) => ok(id) && s.dates[slotDate(s, i)].told.includes(id));
      if (stays) { s.plan[i] = makeWeek(s, i, person(s, stays)); continue; }
    }
    const fits = w.byHand && i !== redo && w.hosts.every((id) => person(s, id) && available(person(s, id), slotDate(s, i)) && !s.plan[i - 1]?.hosts.includes(id));
    if (!fits) s.plan[i] = makeWeek(s, i, i === from ? keep : undefined);
  }
  return s;
}

// Decides the next undecided week for real.
function decide(s) {
  const i = s.plan.length;
  const week = makeWeek(s, i);
  if (!week.off && !week.hosts.length) throw new Error(`Nobody is available on ${slotDate(s, i)}.`);
  s.plan.push(week);
  mark(s, slotDate(s, i), { hosts: undefined, special: undefined, held: undefined });
}
export function roll(state) {
  const s = takeBlocked(copy(state));
  if (!s.people.length) throw new Error('Add people first.');
  if (s.plan.length < PLAN_AHEAD) decide(s);
  return takeBlocked(s);
}

// Decides and locks every week up to and including `until`.
export function lock(state, until) {
  const s = copy(state);
  if (!s.people.length) throw new Error('Add people first.');
  while (slotDate(s, s.plan.length) <= until) decide(s);
  s.plan.forEach((w, i) => { if (slotDate(s, i) <= until) w.locked = true; });
  return s;
}
// Opens every week from `from` on again. The next two stay decided, as if rolled.
export function unlock(state, from) {
  const s = copy(state);
  const at = s.plan.findIndex((w, i) => slotDate(s, i) >= from);
  if (at < 0) return s;
  s.plan.slice(Math.max(at, PLAN_AHEAD)).forEach((w, k) => {
    const date = slotDate(s, Math.max(at, PLAN_AHEAD) + k);
    if (w.off) mark(s, date, { off: true });
    if (w.special) mark(s, date, { hosts: w.hosts, special: w.special });
    else if (isHeld(s, Math.max(at, PLAN_AHEAD) + k)) mark(s, date, { hosts: w.hosts, held: true });
  });
  s.plan.length = Math.min(s.plan.length, Math.max(at, PLAN_AHEAD));
  s.plan.slice(at).forEach((w) => { w.locked = false; });
  return s;
}
const isLocked = (s, i) => s.plan.slice(i).some((w) => w.locked);

// Fills one empty place in week `i` with whoever comes first after everything already decided.
function substitute(s, i, type) {
  const date = slotDate(s, i);
  const near = [i - 1, i, i + 1].flatMap((k) => s.plan[k]?.hosts ?? []);
  const free = ranked(s, s.plan.length).filter((x) => typeAt(x.p, date) === type && available(x.p, date) && !near.includes(x.p.id));
  if (free.length) return free[0].p.id;
  return s.people.find((p) => typeAt(p, date) === type && available(p, date) && !s.plan[i].hosts.includes(p.id))?.id;
}
// Takes someone off locked weeks without moving anybody else's date.
function vacate(s, id, type, when = () => true) {
  s.plan.forEach((w, i) => {
    if (w.special || !w.hosts.includes(id) || !when(slotDate(s, i))) return;
    const other = substitute(s, i, type);
    w.hosts = w.hosts.flatMap((x) => (x !== id ? [x] : other && other !== id ? [other] : []));
    w.byHand = false;
    w.changed = true;
    if (!w.hosts.length) s.plan[i] = { ...makeWeek(s, i), locked: w.locked };
  });
}
// Puts already decided hosts back into the open weeks from `from` on, in the same order.
function reseat(s, from, weeks) {
  for (let i = from; i < s.plan.length; i++) {
    if (s.plan[i].off || s.plan[i].special || isHeld(s, i)) continue;
    const w = weeks.shift();
    s.plan[i] = { ...(w ?? makeWeek(s, i)), locked: s.plan[i].locked };
    for (const id of s.plan[i].hosts) {
      const p = person(s, id);
      if (!available(p, slotDate(s, i))) vacate(s, id, typeAt(p, slotDate(s, i)), (d) => d === slotDate(s, i));
    }
    // A pair that lost someone to a special HH gets a new partner.
    const left = s.plan[i].hosts;
    if (left.length === 1 && typeAt(person(s, left[0]), slotDate(s, i)) === 'mandatory') {
      const partner = substitute(s, i, 'mandatory');
      if (partner) left.push(partner);
    }
  }
  return s;
}

// Where someone could move from week `i`. In a locked plan that is a swap with one person.
export function postponeOptions(s, i, id) {
  const p = person(s, id);
  return [1, 2, 3].flatMap((weeks) => {
    const t = i + weeks;
    const date = slotDate(s, t);
    if (blocked(s, date) || s.plan[t]?.off || s.plan[t]?.special || s.dates?.[date]?.special || (p.away && date <= p.away)) return [];
    if (!isLocked(s, i) || t >= s.plan.length) return [{ weeks, date, swapWith: null }];
    const other = !isHeld(s, t) && s.plan[t].hosts.find((x) => typeAt(person(s, x), slotDate(s, i)) === typeAt(p, slotDate(s, i)) && !s.plan[i].hosts.includes(x) && available(person(s, x), slotDate(s, i)));
    return other && !s.plan[t].hosts.includes(id) ? [{ weeks, date, swapWith: other }] : [];
  });
}
// Takes one person off week `i` and puts them first in line `weeks` turns later.
// A partner keeps the week and gets someone new.
export function postpone(state, i, id, weeks) {
  const s = copy(state);
  if (isLocked(s, i)) {
    const option = postponeOptions(s, i, id).find((o) => o.weeks === weeks);
    if (!option) throw new Error('That date isn’t possible. Pick another.');
    if (option.swapWith) {
      const trade = (w, out, into) => { w.hosts = w.hosts.map((x) => (x === out ? into : x)); w.byHand = true; };
      trade(s.plan[i], id, option.swapWith);
      trade(s.plan[i + weeks], option.swapWith, id);
      return s;
    }
    person(s, id).back = option.date;
    vacate(s, id, person(s, id).type, (d) => d === slotDate(s, i));
    return s;
  }
  person(s, id).back = slotDate(s, i + weeks);
  const rest = s.plan[i].hosts.filter((x) => x !== id);
  refill(s, i, rest.length ? person(s, rest[0]) : undefined);
  if (!s.plan[i].hosts.length) throw new Error('Nobody else is available that week. Call it off instead.');
  while (s.plan.length <= i + weeks && s.plan.length < PLAN_AHEAD) s.plan.push(makeWeek(s, s.plan.length));
  return s;
}
// Gives one person's place in week `i` to someone of the same service type.
export function replace(state, i, id, otherId) {
  const s = copy(state);
  const locked = isLocked(s, i);
  const later = locked ? s.plan.findIndex((w, k) => k > i && !w.special && w.hosts.includes(otherId) && !w.hosts.includes(id)) : -1;
  s.plan[i].hosts = s.plan[i].hosts.map((x) => (x === id ? otherId : x));
  s.plan[i].byHand = true;
  if (!locked) return refill(s, i + 1, undefined, -1);
  if (later >= 0) {
    s.plan[later].hosts = s.plan[later].hosts.map((x) => (x === otherId ? id : x));
    s.plan[later].byHand = true;
    const p = person(s, id);
    if (!available(p, slotDate(s, later))) vacate(s, id, p.type, (d) => d === slotDate(s, later));
  }
  return s;
}
export const replacements = (s, i, id) => s.people
  .filter((p) => typeAt(p, slotDate(s, i)) === typeAt(person(s, id), slotDate(s, i)) && !s.plan[i].hosts.includes(p.id) && available(p, slotDate(s, i)));

// `until` is the last day away, or null. Decided weeks in that time are given to others.
export function setAway(state, id, until) {
  const s = copy(state);
  if (until) dayNumber(until);
  const p = person(s, id);
  p.away = until || null;
  if (until) leaveSpecials(s, id, (d) => d <= until);
  const at = s.plan.findIndex((w, i) => w.hosts.includes(id) && until && slotDate(s, i) <= until);
  if (at < 0) return s;
  if (isLocked(s, at)) vacate(s, id, p.type, (d) => d <= until);
  else {
    const rest = s.plan[at].hosts.filter((x) => x !== id);
    refill(s, at, rest.length ? person(s, rest[0]) : undefined);
  }
  return dropEmpty(s);
}
function dropEmpty(s) {
  const empty = s.plan.findIndex((w) => !w.off && !w.hosts.length);
  if (empty >= 0) s.plan.length = empty;
  return s;
}
// What comes after the decided weeks if nothing changes, through `until`.
export function forecast(state, until) {
  const s = copy(state);
  const from = s.plan.length;
  while (slotDate(s, s.plan.length) <= until) s.plan.push(makeWeek(s, s.plan.length));
  return s.plan.slice(from).map((w, i) => ({ ...w, date: slotDate(s, from + i), status: w.off ? 'off' : 'expected' }));
}
// Every known date in order: past, decided and expected.
export function calendar(s, until) {
  const past = s.history.map((h) => ({ date: h.date, status: h.check ? 'check' : 'done', special: h.special, uncounted: !!h.uncounted, hosts: h.hosts.map((x) => x.id), names: h.hosts.map((x) => x.name) }));
  for (const [date, d] of Object.entries(s.dates)) {
    if (date < s.start && (d.off || d.missed)) past.push({ date, status: d.off ? 'off' : 'missed', hosts: [], names: [] });
  }
  past.sort((a, b) => a.date.localeCompare(b.date));
  const plan = s.plan.map((w, i) => ({ ...w, date: slotDate(s, i), index: i, status: w.off ? 'off' : 'planned' }));
  return [...past, ...[...plan, ...forecast(s, until)].map((w) => ({ ...w, names: w.hosts.map((id) => person(s, id).name) }))]
    .map((w) => ({ ...w, note: s.dates[w.date]?.note ?? '', song: s.dates[w.date]?.song ?? '', told: w.hosts.filter((id) => s.dates[w.date]?.told?.includes(id)) }));
}
export function cancelPostpone(state, id) { const s = copy(state); person(s, id).back = null; return s; }

export function callOff(state, i) {
  const s = cancelSpecial(state, slotDate(state, i));
  const locked = isLocked(s, i);
  const weeks = loose(s, i, i);
  s.plan[i] = { hosts: [], off: true, locked: s.plan[i].locked };
  return locked ? reseat(s, i + 1, weeks) : refill(s, i + 1, undefined, -1);
}
export function putBack(state, i) {
  const s = copy(state);
  mark(s, slotDate(s, i), { off: false });
  const locked = isLocked(s, i);
  const weeks = loose(s, i + 1);
  s.plan[i] = { hosts: [], locked: s.plan[i].locked };
  return locked ? reseat(s, i, weeks) : refill(s, i);
}
// For weeks that aren't decided yet: block the date, or choose the hosts by hand.
export function block(state, date, off) { const s = cancelSpecial(state, date); mark(s, date, { off, hosts: undefined, held: undefined }); return takeBlocked(s); }
export function choose(state, date, ids) {
  const s = cancelSpecial(state, date);
  mark(s, date, { hosts: checkHosts(ids), off: false, held: undefined, ...(!ids && { told: undefined }) });
  if (ids) {
    for (const id of ids) person(s, id).back = null;
    dropOtherTurns(s, date, ids);
  }
  return s;
}
// Setting people for a date moves their turn there: it takes them off any other date in the
// same round, unless they were confirmed for it or it is a special HH.
function dropOtherTurns(s, date, ids) {
  const span = roundLength(s) * stepOf(s);
  const near = (d) => d !== date && Math.abs(dayNumber(d) - dayNumber(date)) <= span;
  for (const [d, info] of Object.entries(s.dates)) {
    if (d >= s.start && near(d) && !info.special && !info.told && info.hosts?.some((id) => ids.includes(id))) mark(s, d, { hosts: undefined });
  }
  for (let i = 0; i < s.plan.length; i++) {
    const w = s.plan[i];
    const d = slotDate(s, i);
    const theirs = w.hosts.filter((id) => ids.includes(id));
    if (d >= date || !near(d) || w.special || !theirs.length || isHeld(s, i)) continue;
    if (isLocked(s, i)) for (const id of theirs) vacate(s, id, typeAt(person(s, id), d), (x) => x === d);
    else {
      const rest = w.hosts.find((id) => !ids.includes(id));
      refill(s, i, rest && person(s, rest));
    }
  }
  return s;
}
// Other dates these people still have in the same round, for a heads-up.
export function otherTurns(s, date, ids) {
  const span = roundLength(s) * stepOf(s);
  return calendar(s, toISO(dayNumber(date) + span))
    .filter((w) => w.date >= s.start && w.date !== date && dayNumber(date) - dayNumber(w.date) <= span && w.hosts.some((id) => ids.includes(id)) && (w.told.length || w.special))
    .map((w) => w.date);
}
export function setNote(state, date, note) { const s = copy(state); mark(s, date, { note: note.trim() }); return s; }
// The invitation song for a date, line breaks kept. Empty text removes it.
export function setSong(state, date, song) { const s = copy(state); mark(s, date, { song: song.replace(/\r\n?/g, '\n').trim() }); return s; }
function checkHosts(ids) {
  if (!ids) return undefined;
  if (!ids.length) throw new Error('Choose at least one person.');
  if (new Set(ids).size !== ids.length) throw new Error('Choose two different people.');
  return ids;
}
// --- Special HHs ---
const planIndex = (s, date) => s.plan.findIndex((w, i) => slotDate(s, i) === date);
function clearEffects(s, date, ids) {
  for (const p of s.people) {
    if (ids && !ids.includes(p.id)) continue;
    if (p.becomesExtra === date) p.becomesExtra = null;
    if (p.leaves === date) p.leaves = null;
  }
}
// Puts people on an upcoming date for an occasion. Whoever was decided for it moves back a week.
export function addSpecial(state, date, ids, { kind, label, counts }) {
  checkHosts(ids);
  if (kind !== 'set' && !label.trim()) throw new Error('Type what the occasion is.');
  const s = cancelSpecial(state, date);
  for (const id of ids) {
    const p = person(s, id);
    if (p.away && date <= p.away) throw new Error(`${p.name} is away then. Change that on the People tab first.`);
    if (p.leaves && date > p.leaves) throw new Error(`${p.name} has already left by then.`);
    p.back = null;
  }
  const special = { kind, label: label.trim(), counts };
  const i = planIndex(s, date);
  const locked = i >= 0 && isLocked(s, i);
  // These people don't also keep a turn after this date.
  const once = counts || kind === 'extra' || kind === 'farewell';
  const wasOff = i >= 0 && s.plan[i].off;
  // Setting someone who was confirmed for a later date replaces that later date.
  if (once) for (const [d, info] of Object.entries(s.dates)) {
    if (d <= date || !info.told?.some((x) => ids.includes(x))) continue;
    const told = info.told.filter((x) => !ids.includes(x));
    mark(s, d, { told: told.length ? told : undefined, ...(info.held && { hosts: undefined, held: undefined }) });
  }
  const weeks = i < 0 ? [] : loose(s, wasOff ? i + 1 : i, i)
    .map((w) => (once ? { ...w, hosts: w.hosts.filter((x) => !ids.includes(x)) } : w)).filter((w) => w.hosts.length);
  for (const id of ids) {
    const p = person(s, id);
    if (kind === 'farewell') p.leaves = date;
    if (kind === 'extra' && p.type === 'mandatory') p.becomesExtra = date;
  }
  if (i < 0) { mark(s, date, { hosts: [...ids], special, off: false, held: undefined }); return takeBlocked(once ? dropOtherTurns(s, date, ids) : s); }
  mark(s, date, { off: false });
  s.plan[i] = { hosts: [...ids], special, byHand: true, locked: s.plan[i].locked };
  const out = locked ? reseat(s, i + 1, weeks) : refill(s, i + 1, undefined, -1);
  return once ? dropOtherTurns(out, date, ids) : out;
}
// Takes a special HH off again. The date goes back to the normal order.
export function cancelSpecial(state, date) {
  const s = copy(state);
  s.dates ??= {};
  const i = planIndex(s, date);
  if (i < 0) {
    if (!s.dates[date]?.special) return s;
    mark(s, date, { hosts: undefined, special: undefined, held: undefined });
    clearEffects(s, date);
    return s;
  }
  if (!s.plan[i].special) return s;
  const locked = isLocked(s, i);
  const weeks = loose(s, i + 1);
  s.plan[i] = { hosts: [], locked: s.plan[i].locked };
  clearEffects(s, date);
  return locked ? reseat(s, i, weeks) : refill(s, i);
}
// Someone who is away or removed also drops out of their special HHs.
function leaveSpecials(s, id, when) {
  const drop = (date, w) => { w.hosts = w.hosts.filter((x) => x !== id); clearEffects(s, date, [id]); return w.hosts.length; };
  for (const [date, d] of Object.entries(s.dates)) {
    if (d.special && d.hosts?.includes(id) && when(date) && !drop(date, d)) mark(s, date, { hosts: undefined, special: undefined, held: undefined });
  }
  s.plan.forEach((w, i) => {
    const date = slotDate(s, i);
    if (w.special && w.hosts.includes(id) && when(date) && !drop(date, w)) {
      const { locked } = w;
      s.plan[i] = { hosts: [] };
      const others = s.people;
      s.people = others.filter((p) => p.id !== id);
      s.plan[i] = { ...makeWeek(s, i), locked };
      s.people = others;
    }
  });
}

// Past HHs nobody has confirmed yet, oldest first. Until then they count as done.
export const toCheck = (s) => s.history.filter((h) => h.check);
export function confirmPast(state, date) { const s = copy(state); delete s.history.find((h) => h.date === date).check; return s; }
// Marks that someone knows they host on this date, or takes that back.
export function setTold(state, date, id, knows) {
  const s = copy(state);
  const told = (s.dates[date]?.told ?? []).filter((x) => x !== id);
  if (knows) told.push(id);
  const free = !told.length && s.dates[date]?.held;
  mark(s, date, { told: told.length ? told : undefined, ...(free && { hosts: undefined, held: undefined }) });
  return holdConfirmed(s);
}
// After a change: who had been told a date that is no longer theirs. Drops those marks,
// and finds their next date so it can be passed on.
export function toldMoved(before, after) {
  const s = copy(after);
  const moved = [];
  const toldOn = (x, d) => x.dates[d]?.told ?? [];
  const dates = [...new Set([...Object.keys(before.dates), ...Object.keys(s.dates)])].filter((d) => d >= s.start && (toldOn(before, d).length || toldOn(s, d).length)).sort();
  if (!dates.length) return { state: s, moved };
  const now = new Map(calendar(s, dates.at(-1)).map((w) => [w.date, w.hosts]));
  for (const date of dates) {
    const here = (id) => now.get(date)?.includes(id);
    for (const id of toldOn(before, date)) if (!here(id) && person(s, id)) moved.push({ id, date });
    const still = toldOn(s, date).filter(here);
    if (still.length !== toldOn(s, date).length) mark(s, date, { told: still.length ? still : undefined });
  }
  if (moved.length) {
    const ahead = calendar(s, slotDate(s, 2 * roundLength(s))).filter((w) => w.date >= s.start);
    for (const m of moved) m.next = ahead.find((w) => w.hosts.includes(m.id))?.date ?? null;
  }
  return { state: s, moved };
}
// Corrects who did a past HH. An empty list means there wasn't one.
// `hosts` holds ids, or plain names for people who left before the app.
export function setPast(state, date, hosts, counts) {
  const s = copy(state);
  const old = s.history.find((h) => h.date === date);
  const uncounted = counts == null ? !!old?.uncounted : !counts;
  const wasCounted = old && !old.uncounted;
  s.history = s.history.filter((h) => h.date !== date);
  mark(s, date, { off: !hosts.length, missed: false });
  const kept = (id) => !uncounted && hosts.includes(id);
  // Whoever didn't do it after all gets their old place in line back.
  if (wasCounted) for (const h of old.hosts) {
    const p = person(s, h.id);
    const later = s.history.some((x) => x.date > date && !x.uncounted && x.hosts.some((y) => y.id === h.id));
    if (p && h.order != null && !later && !kept(h.id)) p.order = h.order;
  }
  if (!hosts.length) return s;
  checkHosts(hosts);
  const special = old?.special;
  s.history.push({ date, hosts: hosts.map((id) => {
    if (typeof id === 'string') return { id: null, name: id };
    const before = old?.hosts.find((x) => x.id === id);
    const p = person(s, id);
    return { id, name: p?.name ?? before.name, order: wasCounted && before ? before.order : p?.order };
  }), ...(special && { special }), ...(uncounted && { uncounted }) });
  s.history.sort((x, y) => x.date.localeCompare(y.date));
  if (!uncounted && s.history.filter((h) => !h.uncounted).at(-1).date === date) {
    for (const id of hosts.filter((x) => !(wasCounted && old.hosts.some((h) => h.id === x)))) { const p = person(s, id); if (p) p.order = topOrder(s) + 1; }
  }
  return s;
}
// Empties a past date again. Its note and song stay.
export function clearPast(state, date) {
  const s = setPast(state, date, []);
  mark(s, date, { off: false });
  return s;
}
// The first date the app itself kept track of. Earlier weeks don't count as turns unless asked.
export const trackedFrom = (s) => [s.start, ...s.history.filter((h) => !h.uncounted).map((h) => h.date), ...Object.keys(s.dates).filter((d) => s.dates[d].missed)].sort()[0];
// HH days between two dates, before `start`, in weeks that have nothing recorded.
export function emptyPast(s, from, to) {
  const week = (d) => Math.floor((dayNumber(d) + 4) / 7);
  const filled = new Set([...s.history.map((h) => h.date), ...Object.keys(s.dates).filter((d) => d < s.start && (s.dates[d].off || s.dates[d].missed)), s.start].map(week));
  const out = [];
  for (let n = 1; slotDate(s, -n) >= from; n++) {
    const date = slotDate(s, -n);
    if (date <= to && !filled.has(week(date))) out.unshift({ date, status: 'empty', hosts: [], names: [], told: [], note: s.dates[date]?.note ?? '', song: s.dates[date]?.song ?? '' });
  }
  return out;
}

function checkName(s, name, id) {
  const n = name.trim();
  if (!n) throw new Error('Type a name first.');
  if (s.people.some((p) => p.id !== id && p.name.toLowerCase() === n.toLowerCase())) throw new Error(`${n} is already on the list.`);
  return n;
}
// New people start level with whoever has the fewest turns, at the back of that group.
export function addPerson(state, name, type) {
  const s = copy(state);
  const base = s.people.length ? Math.min(...s.people.map((p) => turns(s, p))) : 0;
  s.people.push({ id: s.nextId++, name: checkName(s, name), type, base, order: topOrder(s) + 1, back: null });
  return s;
}
export function editPerson(state, id, name, type) {
  const s = copy(state);
  const p = person(s, id);
  p.name = checkName(s, name, id);
  if (p.type === type) return s;
  const old = p.type;
  p.type = type;
  if (isLocked(s, 0)) { vacate(s, id, old); return dropEmpty(s); }
  const at = s.plan.findIndex((w) => !w.special && w.hosts.includes(id));
  return at < 0 ? s : refill(s, at);
}
export function removePerson(state, id) {
  const s = copy(state);
  const { type } = person(s, id);
  leaveSpecials(s, id, () => true);
  s.people = s.people.filter((p) => p.id !== id);
  for (const [date, d] of Object.entries(s.dates)) if (d.hosts?.includes(id)) mark(s, date, { hosts: undefined });
  if (isLocked(s, 0)) { vacate(s, id, type); return dropEmpty(s); }
  const at = s.plan.findIndex((w) => w.hosts.includes(id));
  if (at < 0) return s;
  const rest = s.plan[at].hosts.filter((x) => x !== id);
  refill(s, at, rest.length ? person(s, rest[0]) : undefined);
  return dropEmpty(s);
}
export function shuffle(state, random = Math.random) {
  const s = copy(state);
  const orders = s.people.map((p) => p.order);
  for (let i = orders.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [orders[i], orders[j]] = [orders[j], orders[i]];
  }
  s.people.forEach((p, i) => { p.order = orders[i]; });
  return s;
}

// Checks a backup or saved data before it is used.
export function load(raw) {
  const bad = () => { throw new Error('That isn’t a Happy Hour backup.'); };
  if (raw?.version !== 2 || ![raw.people, raw.plan, raw.history].every(Array.isArray)) bad();
  dayNumber(raw.start);
  if (!Number.isInteger(raw.everyWeeks) || raw.everyWeeks < 1 || !Number.isInteger(raw.nextId)) bad();
  const ids = new Set(raw.people.map((p) => p.id));
  if (ids.size !== raw.people.length) bad();
  for (const p of raw.people) {
    if (!Number.isInteger(p.id) || p.id >= raw.nextId || typeof p.name !== 'string' || !['mandatory', 'extra'].includes(p.type) || !Number.isFinite(p.base) || !Number.isFinite(p.order)) bad();
    if (p.back) dayNumber(p.back);
    for (const k of ['away', 'becomesExtra', 'leaves']) if (p[k]) dayNumber(p[k]);
  }
  if (raw.pastPairs && !(Array.isArray(raw.pastPairs) && raw.pastPairs.every(Array.isArray))) bad();
  for (const w of raw.plan) if (!Array.isArray(w.hosts) || !w.hosts.every((id) => ids.has(id))) bad();
  for (const h of raw.history) { dayNumber(h.date); if (!Array.isArray(h.hosts)) bad(); }
  for (const w of [...raw.plan, ...raw.history, ...Object.values(raw.dates ?? {})]) if (w?.special && typeof w.special.label !== 'string') bad();
  const s = copy(raw);
  s.dates ??= {};
  for (const [date, d] of Object.entries(s.dates)) {
    dayNumber(date);
    if (!d || typeof d !== 'object' || ['note', 'song'].some((k) => d[k] && typeof d[k] !== 'string') || (d.hosts && !Array.isArray(d.hosts))) bad();
    if (d.told) { if (!Array.isArray(d.told)) bad(); d.told = d.told.filter((id) => ids.has(id)); if (!d.told.length) delete d.told; }
    if (d.hosts && !d.hosts.every((id) => ids.has(id))) { delete d.hosts; delete d.special; }
  }
  return s;
}
