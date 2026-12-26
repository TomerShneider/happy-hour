// Who does HH. No DOM here, so it runs in Node tests too.
//
// Everyone has a turn count. The next host is whoever has the fewest turns, and
// among equals whoever has waited longest. Nobody hosts two weeks in a row if someone
// else can. Mandatory people host in pairs that vary, extra people host alone, and hosting counts as one turn per person either way.
// `plan` holds rolled weeks from `start` onward. Once a date passes, it moves to `history`.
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
  return { version: 2, start: toISO(n + ((4 - weekday + 7) % 7)), everyWeeks: 1, nextId: 1, people: [], plan: [], history: [] };
}
const copy = (s) => JSON.parse(JSON.stringify(s));
export const person = (s, id) => s.people.find((p) => p.id === id);
export const hosted = (s, id) => s.history.filter((h) => h.hosts.some((x) => x.id === id)).length;
const turns = (s, p) => p.base + hosted(s, p.id);
const topOrder = (s) => Math.max(0, ...s.people.map((p) => p.order));

// Moves past weeks to history, so plan[0] is the next HH (today still counts).
export function settle(state, today) {
  const s = copy(state);
  for (const p of s.people) if (p.away && p.away < today) p.away = null;
  while (dayNumber(s.start) < dayNumber(today)) {
    const slot = s.plan.shift();
    if (slot && !slot.off && slot.hosts.length) {
      s.history.push({ date: s.start, hosts: slot.hosts.map((id) => ({ id, name: person(s, id).name })) });
      for (const id of slot.hosts) {
        const p = person(s, id);
        p.order = topOrder(s) + 1;
        p.back = null;
      }
    }
    s.start = slotDate(s, 1);
  }
  return s;
}

// The line for week `i`, first in line first. Postponed people lead once they are back.
export const line = (s, i) => ranked(s, i).map((x) => x.p);
export const available = (p, date) => (!p.back || p.back <= date) && !(p.away && date <= p.away);
function ranked(s, i) {
  const date = slotDate(s, i);
  const past = s.history.at(-1);
  const justHosted = i > 0 ? s.plan[i - 1].hosts : past?.date === slotDate(s, -1) ? past.hosts.map((x) => x.id) : [];
  const before = s.plan.slice(0, i).flatMap((w) => (w.off ? [] : w.hosts));
  return s.people
    .filter((p) => available(p, date) || (before.includes(p.id) && !(p.away && date <= p.away)))
    .map((p) => {
      const at = before.lastIndexOf(p.id);
      return { p, rest: justHosted.includes(p.id), due: !!p.back && at < 0, n: turns(s, p) + before.filter((id) => id === p.id).length, order: at < 0 ? p.order : 1e9 + at };
    })
    .sort((a, b) => a.rest - b.rest || b.due - a.due || a.n - b.n || a.order - b.order);
}

// How often two people have hosted together, counting planned weeks before `i`.
// `pastPairs` holds pairs from before the app. They affect pairing only, never turn counts.
function timesTogether(s, a, b, i) {
  const both = (ids) => ids.includes(a) && ids.includes(b);
  return (s.pastPairs ?? []).filter(both).length + s.history.filter((h) => both(h.hosts.map((x) => x.id))).length + s.plan.slice(0, i).filter((w) => both(w.hosts)).length;
}
// Weeks between week `i` and the last time this person hosted.
function weeksSince(s, id, i) {
  for (let k = i - 1; k >= 0; k--) if (s.plan[k].hosts.includes(id)) return i - k;
  const past = s.history.filter((h) => h.hosts.some((x) => x.id === id)).at(-1);
  return past ? (dayNumber(slotDate(s, i)) - dayNumber(past.date)) / (7 * s.everyWeeks) : Infinity;
}
// The partner has as few turns as anyone who could be one. Among the next few of
// those in line who have had a break of at least about half a round, it is whoever
// this person has hosted with least.
function partnerFor(s, i, ready, first) {
  const all = ready.filter((x) => x.p.type === 'mandatory' && x !== first);
  if (!all.length || all[0].due) return all[0];
  const level = all.filter((x) => x.n === all[0].n && x.rest === all[0].rest);
  const pairs = s.people.filter((p) => p.type === 'mandatory').length / 2;
  const round = Math.ceil(pairs) + s.people.filter((p) => p.type === 'extra').length;
  const near = level.slice(0, Math.max(3, Math.ceil(level.length / 2))).filter((x, k) => k === 0 || weeksSince(s, x.p.id, i) >= round * 0.5);
  const together = near.map((x) => timesTogether(s, first.p.id, x.p.id, i));
  return near[together.indexOf(Math.min(...together))];
}

function pick(s, i, keep) {
  const ready = ranked(s, i);
  const first = keep ? ready.find((x) => x.p.id === keep.id) : ready[0];
  if (!first) return [];
  if (first.p.type === 'extra') return [first.p.id];
  const partner = partnerFor(s, i, ready, first);
  if (!keep) {
    // Finish the round with solo people before a partner has to take an additional turn.
    const solo = ready.find((x) => x.p.type === 'extra');
    const others = s.people.some((q) => q.type === 'mandatory' && q.id !== first.p.id);
    const partnerAhead = partner && !first.due && partner.n > first.n && solo?.n === first.n;
    // Or every possible partner is unavailable: a solo person goes and the pair waits.
    if (solo && (partnerAhead || (!partner && others))) return [solo.p.id];
  }
  return partner ? [first.p.id, partner.p.id] : [first.p.id];
}

// A rolled week, with the line as it stood, so the app can show why these people were picked.
function makeWeek(s, i, keep) {
  return { hosts: pick(s, i, keep), kept: keep?.id ?? null, line: ranked(s, i).map((x) => ({ id: x.p.id, n: x.n, due: x.due })) };
}

// Redoes planned weeks. A later week set by hand stays if its people can still do it.
function refill(s, from, keep, redo = from) {
  for (let i = from; i < s.plan.length; i++) {
    const w = s.plan[i];
    if (w.off) continue;
    const fits = w.byHand && i !== redo && w.hosts.every((id) => person(s, id) && available(person(s, id), slotDate(s, i)) && !s.plan[i - 1]?.hosts.includes(id));
    if (!fits) s.plan[i] = makeWeek(s, i, i === from ? keep : undefined);
  }
  return s;
}

export function roll(state) {
  const s = copy(state);
  if (!s.people.length) throw new Error('Add people first.');
  if (s.plan.length >= PLAN_AHEAD) return s;
  const week = makeWeek(s, s.plan.length);
  if (!week.hosts.length) throw new Error('Nobody is available that week.');
  s.plan.push(week);
  return s;
}

// Takes one person off week `i` and puts them first in line `weeks` turns later.
// A partner keeps the week and gets someone new.
export function postpone(state, i, id, weeks) {
  const s = copy(state);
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
  s.plan[i].hosts = s.plan[i].hosts.map((x) => (x === id ? otherId : x));
  s.plan[i].byHand = true;
  return refill(s, i + 1, undefined, -1);
}
export const replacements = (s, i, id) => line(s, i).filter((p) => p.type === person(s, id).type && !s.plan[i].hosts.includes(p.id));

// `until` is the last day away, or null. Rolled weeks in that time are given to others.
export function setAway(state, id, until) {
  const s = copy(state);
  if (until) dayNumber(until);
  person(s, id).away = until || null;
  const at = s.plan.findIndex((w, i) => w.hosts.includes(id) && until && slotDate(s, i) <= until);
  if (at < 0) return s;
  const rest = s.plan[at].hosts.filter((x) => x !== id);
  refill(s, at, rest.length ? person(s, rest[0]) : undefined);
  return dropEmpty(s);
}
function dropEmpty(s) {
  const empty = s.plan.findIndex((w) => !w.off && !w.hosts.length);
  if (empty >= 0) s.plan.length = empty;
  return s;
}
// Who would come after the rolled weeks if nothing changes.
export function forecast(state, count) {
  const s = copy(state);
  const from = s.plan.length;
  while (s.plan.length < from + count) s.plan.push(makeWeek(s, s.plan.length));
  return s.plan.slice(from).map((w, i) => ({ date: slotDate(s, from + i), hosts: w.hosts }));
}
export function cancelPostpone(state, id) { const s = copy(state); person(s, id).back = null; return s; }
export function callOff(state, i) { const s = copy(state); s.plan[i] = { hosts: [], off: true }; return refill(s, i + 1, undefined, -1); }
export function putBack(state, i) { const s = copy(state); s.plan[i] = { hosts: [] }; return refill(s, i); }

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
  p.type = type;
  const at = s.plan.findIndex((w) => w.hosts.includes(id));
  return at < 0 ? s : refill(s, at);
}
export function removePerson(state, id) {
  const s = copy(state);
  s.people = s.people.filter((p) => p.id !== id);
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
export function undoHistory(state, index) { const s = copy(state); s.history.splice(index, 1); return s; }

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
    if (p.away) dayNumber(p.away);
  }
  if (raw.pastPairs && !(Array.isArray(raw.pastPairs) && raw.pastPairs.every(Array.isArray))) bad();
  for (const w of raw.plan) if (!Array.isArray(w.hosts) || !w.hosts.every((id) => ids.has(id))) bad();
  for (const h of raw.history) { dayNumber(h.date); if (!Array.isArray(h.hosts)) bad(); }
  return copy(raw);
}
