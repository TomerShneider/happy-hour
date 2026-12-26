// Schedule logic. No DOM here, so it runs in Node tests too.
// Turn i falls on start + i * everyWeeks. `turns` holds one-off changes and is
// used up first; after it, `hosts` repeats in order.
const DAY = 864e5;

export function dayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const n = m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / DAY : NaN;
  if (!Number.isFinite(n) || toISO(n) !== iso) throw new Error(`"${iso}" is not a valid date (YYYY-MM-DD).`);
  return n;
}
export const toISO = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const todayISO = (d = new Date()) => toISO(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);

export function normalize(raw) {
  const hosts = (Array.isArray(raw?.hosts) ? raw.hosts : []).map((h) => String(h).trim()).filter(Boolean);
  if (!hosts.length) throw new Error('hosts.json needs at least one name in "hosts".');
  if (new Set(hosts.map((h) => h.toLowerCase())).size !== hosts.length) throw new Error('Each name in "hosts" must be different.');
  dayNumber(raw.start);
  const everyWeeks = Number(raw.everyWeeks);
  if (!Number.isInteger(everyWeeks) || everyWeeks < 1) throw new Error('"everyWeeks" must be a whole number, 1 or more.');
  const turns = (Array.isArray(raw.turns) ? raw.turns : []).map((t) => (t === null ? null : String(t).trim()));
  return { title: String(raw.title || 'Happy Hour'), start: raw.start, everyWeeks, hosts, turns };
}

const copy = (c) => ({ ...c, hosts: [...c.hosts], turns: [...c.turns] });
const rotate = (list, n) => list.map((_, i) => list[(i + n) % list.length]);

// Drops turns already past, so turn 0 is the next one (today still counts).
export function rebase(config, today) {
  const c = copy(config);
  const step = c.everyWeeks * 7;
  const passed = Math.max(0, Math.ceil((dayNumber(today) - dayNumber(c.start)) / step));
  c.start = toISO(dayNumber(c.start) + passed * step);
  const beyond = Math.max(0, passed - c.turns.length);
  c.turns = c.turns.slice(passed);
  c.hosts = rotate(c.hosts, beyond % c.hosts.length);
  return c;
}

export function schedule(c, count) {
  return Array.from({ length: count }, (_, i) => ({
    date: toISO(dayNumber(c.start) + i * c.everyWeeks * 7),
    host: i < c.turns.length ? c.turns[i] : c.hosts[(i - c.turns.length) % c.hosts.length],
  }));
}

// Writes the first `n` turns out explicitly so they can be edited one by one.
function writeOut(config, n) {
  const c = copy(config);
  while (c.turns.length < n) {
    c.turns.push(c.hosts[0]);
    c.hosts = rotate(c.hosts, 1);
  }
  return c;
}

export function skip(config, i) { const c = writeOut(config, i + 1); c.turns.splice(i, 1); return c; }
export function callOff(config, i) { const c = writeOut(config, i); c.turns.splice(i, 0, null); return c; }
export function putBack(config, i) { const c = copy(config); if (c.turns[i] === null) c.turns.splice(i, 1); return c; }
export function swap(config, a, b) {
  const c = writeOut(config, Math.max(a, b) + 1);
  [c.turns[a], c.turns[b]] = [c.turns[b], c.turns[a]];
  return c;
}

const taken = (c, name, except = -1) => c.hosts.some((h, i) => i !== except && h.toLowerCase() === name.toLowerCase());
export function addHost(config, name) {
  const n = name.trim();
  if (!n) throw new Error('Type a name first.');
  if (taken(config, n)) throw new Error(`${n} is already in the rotation.`);
  return { ...copy(config), hosts: [...config.hosts, n] };
}
export function renameHost(config, i, name) {
  const n = name.trim();
  if (!n) throw new Error('A name can’t be empty.');
  if (taken(config, n, i)) throw new Error(`${n} is already in the rotation.`);
  const c = copy(config);
  const old = c.hosts[i];
  c.hosts[i] = n;
  c.turns = c.turns.map((t) => (t === old ? n : t));
  return c;
}
export function removeHost(config, i) {
  if (config.hosts.length < 2) throw new Error('The rotation needs at least one person.');
  const c = copy(config);
  const [gone] = c.hosts.splice(i, 1);
  c.turns = c.turns.filter((t) => t !== gone);
  return c;
}
export function moveUp(config, i) {
  const c = copy(config);
  if (i > 0) [c.hosts[i - 1], c.hosts[i]] = [c.hosts[i], c.hosts[i - 1]];
  return c;
}
