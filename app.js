import * as rota from './rota.js';

const $ = (id) => document.getElementById(id);
const DRAFT = 'happy-hour-draft';
const SHOWN = 10;
let published = null;
let draft = null;
let editing = false;

const store = {
  get() { try { return rota.normalize(JSON.parse(localStorage.getItem(DRAFT))); } catch { return null; } },
  set(c) { try { c ? localStorage.setItem(DRAFT, JSON.stringify(c)) : localStorage.removeItem(DRAFT); } catch { /* storage off: the draft lasts until the app closes */ } },
};

function el(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  if (text != null) node.textContent = text;
  return node;
}
const fmt = (iso, options) => new Date(rota.dayNumber(iso) * 864e5).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
const short = (iso) => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' });
const long = (iso) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });

function notify(text) { $('notice').textContent = text || ''; $('notice').hidden = !text; }

function apply(change) {
  try {
    draft = change(rota.rebase(draft ?? published, rota.todayISO()));
    store.set(draft);
    render();
  } catch (err) { render(); notify(err.message); }
}

// The rotation as a citrus wheel: one segment per person, the next host's filled in.
function drawWheel(hosts, next) {
  const n = hosts.length;
  const at = Math.max(0, hosts.indexOf(next));
  const pt = (r, a) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  let svg = '<circle r="98" fill="var(--rind)"/><circle r="88" fill="var(--pith)"/>';
  if (n === 1) svg += '<circle r="80" fill="var(--rind)"/>';
  else for (let i = 0; i < n; i++) {
    const half = Math.PI / n;
    const mid = (i - at) * 2 * half;
    const inner = Math.min(4 / Math.sin(half), 40);
    const a = half - Math.asin(Math.min(.9, 2.5 / 80));
    const fill = i === at ? 'var(--rind)' : 'var(--pulp)';
    svg += `<path fill="${fill}" stroke="${fill}" stroke-width="5" stroke-linejoin="round" d="M${pt(inner, mid)}L${pt(77, mid - a * .94)}A77 77 0 0 1 ${pt(77, mid + a * .94)}Z"/>`;
  }
  $('wheel').innerHTML = svg;
}

function render() {
  const today = rota.todayISO();
  const c = rota.rebase(draft ?? published, today);
  const turns = rota.schedule(c, c.turns.length + SHOWN);
  const nextAt = turns.findIndex((t) => t.host !== null);
  const next = turns[nextAt];
  const days = rota.dayNumber(next.date) - rota.dayNumber(today);

  document.title = $('title').textContent = c.title;
  $('edit').hidden = false;
  $('edit').textContent = editing ? 'Done' : 'Edit';
  $('hero').hidden = editing;
  $('editor').hidden = !editing;
  $('coming').hidden = false;
  $('coming-title').textContent = editing ? 'Upcoming' : 'After that';
  $('coming-help').hidden = !editing;
  notify(draft ? 'These changes are only on this phone. Tap Edit, then Publish, to share them.' : '');
  if (draft && editing) notify('Unpublished changes, only on this phone.');

  $('when').textContent = days === 0 ? 'Hosting today' : days === 1 ? 'Hosting tomorrow' : `Hosting in ${days} days`;
  $('next').textContent = next.host;
  $('date').textContent = long(next.date);
  drawWheel(c.hosts, next.host);

  const rows = turns.slice(0, SHOWN).map((t, i) => {
    if (!editing && i === nextAt) return null;
    const li = el('li');
    const row = el(editing ? 'button' : 'div', null, { className: t.host === null ? 'row off' : 'row' });
    row.append(el('b', t.host ?? 'No happy hour'), el('span', short(t.date)));
    if (editing) row.onclick = () => openTurn(c, turns, i);
    li.append(row);
    return li;
  });
  $('list').replaceChildren(...rows.filter(Boolean));

  if (!editing) return;
  $('people').replaceChildren(...c.hosts.map((name, i) => {
    const li = el('li');
    const input = el('input', null, { value: name, maxLength: 30, autocomplete: 'off', enterKeyHint: 'done' });
    input.setAttribute('aria-label', `Name of person ${i + 1}`);
    input.onchange = () => apply((x) => rota.renameHost(x, i, input.value));
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    const up = el('button', '↑', { disabled: i === 0, onclick: () => apply((x) => rota.moveUp(x, i)) });
    up.setAttribute('aria-label', `Move ${name} up`);
    const remove = el('button', '✕', { className: 'remove', disabled: c.hosts.length < 2, onclick: () => { if (confirm(`Remove ${name} from the rotation?`)) apply((x) => rota.removeHost(x, i)); } });
    remove.setAttribute('aria-label', `Remove ${name}`);
    li.append(input, up, remove);
    return li;
  }));
  $('start').value = c.start;
  $('start').min = today;
  if (![...$('every').options].some((o) => +o.value === c.everyWeeks)) $('every').append(el('option', `Every ${c.everyWeeks} weeks`, { value: c.everyWeeks }));
  $('every').value = c.everyWeeks;
  $('publish').disabled = $('discard').disabled = !draft;
}

function openTurn(c, turns, i) {
  const { host, date } = turns[i];
  const choose = (text, change) => el('button', text, { onclick: () => { $('turn').close(); apply(change); } });
  $('turn-title').textContent = `${host ?? 'No happy hour'}, ${short(date)}`;
  const body = [];
  if (host === null) body.push(choose('Put it back on', (x) => rota.putBack(x, i)));
  else {
    if (c.hosts.length > 1) body.push(choose(`Skip ${host}, everyone moves up`, (x) => rota.skip(x, i)));
    body.push(choose('Call it off, everyone moves back', (x) => rota.callOff(x, i)));
    const seen = new Set([host, null]);
    const others = turns.map((t, k) => ({ ...t, k })).filter((t) => t.k > i && !seen.has(t.host) && seen.add(t.host));
    if (others.length) body.push(el('h3', 'Or swap with'));
    for (const t of others) body.push(choose(`${t.host}, ${short(t.date)}`, (x) => rota.swap(x, i, t.k)));
  }
  $('turn-body').replaceChildren(...body);
  $('turn').showModal();
}

$('edit').onclick = () => { editing = !editing; render(); scrollTo(0, 0); };
$('add').onsubmit = (e) => {
  e.preventDefault();
  const name = $('add-name').value;
  apply((c) => { const out = rota.addHost(c, name); $('add-name').value = ''; return out; });
};
$('start').onchange = (e) => apply((c) => {
  if (!e.target.value || e.target.value < rota.todayISO()) throw new Error('Pick today or a later date.');
  return { ...c, start: e.target.value };
});
$('every').onchange = (e) => apply((c) => ({ ...c, everyWeeks: +e.target.value }));
$('discard').onclick = () => { if (confirm('Discard your unpublished changes?')) { draft = null; store.set(null); render(); } };

$('share').onclick = async () => {
  const text = `${$('next').textContent} is hosting happy hour on ${$('date').textContent}.`;
  const url = location.href.split(/[?#]/)[0];
  try {
    if (navigator.share) await navigator.share({ text, url });
    else { await navigator.clipboard.writeText(`${text} ${url}`); notify('Copied. Paste it in your group chat.'); }
  } catch (err) { if (err.name !== 'AbortError') notify('Sharing didn’t work on this device.'); }
};

$('publish').onclick = () => {
  $('json').value = JSON.stringify(draft, null, 2) + '\n';
  $('copy').textContent = 'Copy the new rotation';
  // username.github.io/repo/ -> github.com/username/repo
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : 'TomerShneider';
  const repo = location.hostname.endsWith('.github.io') ? location.pathname.split('/')[1] : 'happy-hour';
  $('github').href = `https://github.com/${owner}/${repo}/edit/main/hosts.json`;
  $('publish-box').showModal();
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('json').value); $('copy').textContent = 'Copied'; }
  catch { document.querySelector('#publish-box details').open = true; $('json').select(); }
};

async function load() {
  try {
    const res = await fetch('hosts.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`hosts.json didn’t load (error ${res.status}).`);
    published = rota.normalize(await res.json());
    const today = rota.todayISO();
    // Once GitHub serves what was drafted, the draft has done its job.
    if (draft && JSON.stringify(rota.rebase(draft, today)) === JSON.stringify(rota.rebase(published, today))) { draft = null; store.set(null); }
    if (!editing) render();
  } catch (err) {
    if (!published) notify(err instanceof SyntaxError ? 'hosts.json isn’t valid. Check the last change to it on GitHub.' : err instanceof TypeError ? 'You’re offline. Connect once to load the rotation.' : err.message);
  }
}
draft = store.get();
load();
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
