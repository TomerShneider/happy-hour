// Who does HH. No DOM here, so it runs in Node tests too.
//
// Everyone has a turn count. The next host is whoever has the fewest turns, and
// among equals whoever has waited longest. Mandatory people host in pairs, extra
// people host alone, and hosting counts as one turn per person either way.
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
function ranked(s, i) {
  const date = slotDate(s, i);
  const before = s.plan.slice(0, i).flatMap((w) => (w.off ? [] : w.hosts));
  return s.people
    .filter((p) => !p.back || p.back <= date || before.includes(p.id))
    .map((p) => {
      const at = before.lastIndexOf(p.id);
      return { p, due: !!p.back && at < 0, n: turns(s, p) + before.filter((id) => id === p.id).length, order: at < 0 ? p.order : 1e9 + at };
    })
    .sort((a, b) => b.due - a.due || a.n - b.n || a.order - b.order);
}

function pick(s, i, keep) {
  const ready = ranked(s, i);
  const first = keep ? ready.find((x) => x.p.id === keep.id) : ready[0];
  if (!first) return [];
  if (first.p.type === 'extra') return [first.p.id];
  const partner = ready.find((x) => x.p.type === 'mandatory' && x !== first);
  if (!keep) {
    // Finish the round with solo people before a partner has to take an additional turn.
    const solo = ready.find((x) => x.p.type === 'extra');
    const others = s.people.some((q) => q.type === 'mandatory' && q.id !== first.p.id);
    const partnerAhead = partner && !first.due && partner.n > first.n && solo?.n === first.n;
    // Or every possible partner is postponed: a solo person goes and the pair waits.
    if (solo && (partnerAhead || (!partner && others))) return [solo.p.id];
  }
  return partner ? [first.p.id, partner.p.id] : [first.p.id];
}

// A rolled week, with the line as it stood, so the app can show why these people were picked.
function makeWeek(s, i, keep) {
  return { hosts: pick(s, i, keep), kept: keep?.id ?? null, line: ranked(s, i).map((x) => ({ id: x.p.id, n: x.n, due: x.due })) };
}

function refill(s, from, keep) {
  for (let i = from; i < s.plan.length; i++) {
    if (!s.plan[i].off) s.plan[i] = makeWeek(s, i, i === from ? keep : undefined);
  }
  return s;
}

export function roll(state) {
  const s = copy(state);
  if (!s.people.length) throw new Error('Add people first.');
  if (s.plan.length >= PLAN_AHEAD) return s;
  const week = makeWeek(s, s.plan.length);
  if (!week.hosts.length) throw new Error('Everyone is postponed that week.');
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
export function cancelPostpone(state, id) { const s = copy(state); person(s, id).back = null; return s; }
export function callOff(state, i) { const s = copy(state); s.plan[i] = { hosts: [], off: true }; return refill(s, i + 1); }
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
  const empty = s.plan.findIndex((w) => !w.off && !w.hosts.length);
  if (empty >= 0) s.plan.length = empty;
  return s;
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
  }
  for (const w of raw.plan) if (!Array.isArray(w.hosts) || !w.hosts.every((id) => ids.has(id))) bad();
  for (const h of raw.history) { dayNumber(h.date); if (!Array.isArray(h.hosts)) bad(); }
  return copy(raw);
}
