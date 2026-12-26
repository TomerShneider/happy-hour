import * as rota from './rota.js';

const $ = (id) => document.getElementById(id);
const KEY = 'happy-hour-v2';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let state;
let before = null; // for Undo
let tab = 'hh';
let shownWeek = 0; // the week the wheel points at
let angle = 0;
let rolling = false;

function el(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  if (text != null) node.textContent = text;
  return node;
}
const fmt = (iso, options) => new Date(rota.dayNumber(iso) * 864e5).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
const short = (iso) => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' });
const name = (id) => rota.person(state, id).name;
const names = (ids) => ids.map(name).join(' & ');
// Weeks run Sunday to Saturday.
const week = (iso) => Math.floor((rota.dayNumber(iso) + 4) / 7);
function weekLabel(iso) {
  const n = week(iso) - week(rota.todayISO());
  return n === 0 ? 'this week' : n === 1 ? 'next week' : `in ${n} weeks`;
}
const cap = (t) => t[0].toUpperCase() + t.slice(1);

function notify(text, undo = false) {
  $('notice-text').textContent = text || '';
  $('undo').hidden = !undo;
  $('notice').hidden = !text;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
// Runs a change. `message` gets the new state and returns what to tell the user.
function apply(change, message) {
  try {
    const old = state;
    state = change(rota.settle(state, rota.todayISO()));
    before = old;
    const saved = save();
    render();
    if (!saved) notify('This phone isn’t letting the app save. Changes will be lost when you close it.');
    else notify(message?.(), !!message);
    return true;
  } catch (err) { render(); notify(err.message); return false; }
}

const escape = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function drawWheel() {
  const all = state.people;
  const n = all.length;
  const on = state.plan[shownWeek]?.hosts ?? [];
  const pt = (r, a) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  let svg = '<circle r="98" fill="var(--rind)"/><circle r="89" fill="var(--pith)"/>';
  all.forEach((p, i) => {
    const mid = (i * 2 * Math.PI) / n;
    const half = Math.PI / n;
    const chosen = on.includes(p.id);
    const fill = chosen ? 'var(--rind)' : 'var(--pulp)';
    if (n === 1) svg += `<circle r="80" fill="${fill}"/>`;
    else {
      const inner = Math.min(4 / Math.sin(half), 34);
      const a = half - 0.045;
      svg += `<path fill="${fill}" stroke="${fill}" stroke-width="4" stroke-linejoin="round" d="M${pt(inner, mid)}L${pt(80, mid - a)}A80 80 0 0 1 ${pt(80, mid + a)}Z"/>`;
    }
    const label = [...p.name].length > 9 ? [...p.name].slice(0, 8).join('') + '…' : p.name;
    if (n <= 30) svg += `<text class="${chosen ? 'on' : ''}" transform="rotate(${(mid * 180) / Math.PI - 90}) translate(56 3.5)" text-anchor="middle">${escape(label)}</text>`;
  });
  $('spin').innerHTML = svg;
}
// Turns the wheel so the chosen person sits under the pointer.
function aim(turns = 0) {
  const id = state.plan[shownWeek]?.hosts[0];
  const at = state.people.findIndex((p) => p.id === id);
  const target = at < 0 ? 0 : (-at * 360) / state.people.length;
  angle = turns ? angle - (angle % 360) - 360 * turns + target : target;
  $('spin').style.transitionDuration = turns ? '' : '0s';
  $('spin').style.transform = `rotate(${angle}deg)`;
}

function renderSlots() {
  const slots = [];
  for (let i = 0; i < rota.PLAN_AHEAD; i++) {
    const date = rota.slotDate(state, i);
    const slot = state.plan[i];
    const box = el('div', null, { className: 'slot' });
    box.append(el('p', `${cap(weekLabel(date))}, ${short(date)}`, { className: 'when' }));
    const links = el('div', null, { className: 'links' });
    if (!slot) box.append(el('p', 'Not rolled yet', { className: 'wait' }));
    else if (slot.off) {
      box.append(el('p', 'No HH', { className: 'who' }));
      links.append(el('button', 'Put it back on', { className: 'quiet', onclick: () => apply((s) => rota.putBack(s, i), () => `HH is back on for ${short(date)}.`) }));
    } else {
      box.append(el('p', names(slot.hosts), { className: 'who' }));
      box.append(el('p', slot.hosts.length > 1 ? 'are doing HH' : 'is doing HH', { className: 'does' }));
      if (slot.hosts.length === 1 && rota.person(state, slot.hosts[0]).type === 'mandatory') box.append(el('p', 'No partner available, so they’re on their own.', { className: 'help' }));
      links.append(
        el('button', 'Postpone', { className: 'quiet', onclick: () => openPostpone(i) }),
        el('button', 'No HH this time', { className: 'quiet', onclick: () => apply((s) => rota.callOff(s, i), () => `No HH on ${short(date)}. ${names(slot.hosts)} moved to the next one.`) }),
      );
    }
    if (links.children.length) box.append(links);
    slots.push(box);
  }
  $('slots').replaceChildren(...slots);
}

function render() {
  for (const t of ['hh', 'people', 'more']) $(`tab-${t}`).hidden = t !== tab;
  for (const b of document.querySelectorAll('nav button')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');

  const any = state.people.length > 0;
  $('empty').hidden = any;
  $('hh').hidden = !any;
  if (shownWeek >= state.plan.length) shownWeek = 0;
  drawWheel();
  aim();
  renderSlots();
  const full = state.plan.length >= rota.PLAN_AHEAD;
  $('roll').hidden = full;
  $('roll').disabled = false;
  if (!full) $('roll').textContent = `Roll for ${short(rota.slotDate(state, state.plan.length))}`;
  $('share').hidden = !state.plan.some((w) => w.hosts.length);

  $('people-box').hidden = !any;
  const planned = new Map();
  state.plan.forEach((w, i) => w.hosts.forEach((id) => { if (!planned.has(id)) planned.set(id, i); }));
  const rest = state.people.filter((p) => !planned.has(p.id));
  const order = rota.line(state, state.plan.length).filter((p) => !planned.has(p.id));
  const waiting = rest.filter((p) => !order.includes(p)).sort((a, b) => a.back.localeCompare(b.back));
  const list = [...[...planned.keys()].map((id) => rota.person(state, id)), ...order, ...waiting];
  $('people').replaceChildren(...list.map((p) => {
    const li = el('li');
    const row = el('button', null, { className: 'row', onclick: () => openPerson(p) });
    const left = el('span');
    const status = planned.has(p.id) ? `HH ${short(rota.slotDate(state, planned.get(p.id)))}` : p.back ? `Postponed to ${short(p.back)}` : '';
    left.append(el('b', p.name), el('small', [p.type === 'mandatory' ? 'Mandatory' : 'Extra', status].filter(Boolean).join(', ')));
    const n = rota.hosted(state, p.id);
    row.append(left, el('span', n === 1 ? '1 time' : `${n} times`));
    li.append(row);
    return li;
  }));

  $('start').value = state.start;
  $('start').min = rota.todayISO();
  $('every').value = state.everyWeeks;
  $('no-history').hidden = state.history.length > 0;
  $('history').replaceChildren(...state.history.map((h, i) => {
    const li = el('li');
    const row = el('div', null, { className: 'row' });
    const who = h.hosts.map((x) => x.name).join(' & ');
    const left = el('span');
    left.append(el('b', who), el('small', short(h.date)));
    row.append(left, el('button', 'Didn’t happen', { onclick: () => apply((s) => rota.undoHistory(s, i), () => `Removed. That turn no longer counts for ${who}.`) }));
    li.append(row);
    return li;
  }).reverse());
}

function openDialog(title, ...body) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...body);
  $('dialog').showModal();
}
function openPostpone(i) {
  const { hosts } = state.plan[i];
  const body = [];
  for (const id of hosts) {
    body.push(el('p', `${name(id)} can’t do ${short(rota.slotDate(state, i))}. Move to:`));
    for (const weeks of [1, 2, 3]) {
      const to = rota.slotDate(state, i + weeks);
      body.push(el('button', `${cap(weekLabel(to))}, ${short(to)}`, { onclick: () => {
        $('dialog').close();
        shownWeek = i;
        apply((s) => rota.postpone(s, i, id, weeks), () => `${name(id)} moved to ${short(to)}. ${names(state.plan[i].hosts)} now ${state.plan[i].hosts.length > 1 ? 'have' : 'has'} ${short(rota.slotDate(state, i))}.`);
      } }));
    }
  }
  openDialog('Postpone', ...body);
}
function openPerson(p) {
  const input = el('input', null, { value: p.name, maxLength: 30, autocomplete: 'off' });
  input.setAttribute('aria-label', 'Name');
  const pick = document.querySelector('#add .pick').cloneNode(true);
  for (const r of pick.querySelectorAll('input')) { r.name = 'edit-type'; r.checked = r.value === p.type; }
  const body = [input, pick, el('button', 'Save', { className: 'main', onclick: () => {
    const type = pick.querySelector('input:checked').value;
    $('dialog').close();
    apply((s) => rota.editPerson(s, p.id, input.value, type), () => `Saved ${name(p.id)}.`);
  } })];
  if (p.back && !state.plan.some((w) => w.hosts.includes(p.id))) body.push(el('button', 'Cancel postponement', { onclick: () => { $('dialog').close(); apply((s) => rota.cancelPostpone(s, p.id), () => `${p.name} is back in line.`); } }));
  body.push(el('button', 'Remove from the wheel', { className: 'bad', onclick: () => { $('dialog').close(); apply((s) => rota.removePerson(s, p.id), () => `Removed ${p.name}.`); } }));
  openDialog(p.name, ...body);
}

$('roll').onclick = () => {
  if (rolling) return;
  let next;
  try { next = rota.roll(rota.settle(state, rota.todayISO())); } catch (err) { notify(err.message); return; }
  notify('');
  rolling = true;
  before = null;
  state = next;
  shownWeek = state.plan.length - 1;
  const saved = save();
  // Spin with nobody highlighted, then reveal.
  const hosts = state.plan[shownWeek].hosts;
  $('roll').disabled = true;
  $('roll').textContent = 'Rolling…';
  state.plan[shownWeek].hosts = [];
  drawWheel();
  state.plan[shownWeek].hosts = hosts;
  $('spin').getBoundingClientRect();
  aim(5);
  scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => {
    rolling = false;
    render();
    if (!saved) notify('This phone isn’t letting the app save. Changes will be lost when you close it.');
  }, calm.matches ? 0 : 2300);
};
$('undo').onclick = () => { if (before) { state = before; before = null; save(); render(); notify('Undone.'); } };
$('go-people').onclick = () => show('people');
function show(t) { if (rolling) return; tab = t; notify(''); render(); scrollTo(0, 0); }
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);

$('add').onsubmit = (e) => {
  e.preventDefault();
  const text = $('add-name').value;
  const type = document.querySelector('[name=add-type]:checked').value;
  if (apply((s) => rota.addPerson(s, text, type), () => `Added ${text.trim()}.`)) $('add-name').value = '';
};
$('shuffle').onclick = () => apply(rota.shuffle, () => 'Shuffled. Weeks already rolled stay the same.');
$('start').onchange = (e) => apply((s) => {
  if (!e.target.value || e.target.value < rota.todayISO()) throw new Error('Pick today or a later date.');
  return { ...s, start: e.target.value };
}, () => `Next HH is ${short(state.start)}.`);
$('every').onchange = (e) => apply((s) => ({ ...s, everyWeeks: +e.target.value }), () => 'Schedule changed.');

async function shareOr(data, fallback) {
  try { if (navigator.share && (!data.files || navigator.canShare?.(data))) await navigator.share(data); else await fallback(); }
  catch (err) { if (err.name !== 'AbortError') notify('Sharing didn’t work on this device.'); }
}
$('share').onclick = () => {
  const text = state.plan.map((w, i) => {
    const date = rota.slotDate(state, i);
    if (w.off) return `No HH ${weekLabel(date)} (${short(date)}).`;
    return `${names(w.hosts)} ${w.hosts.length > 1 ? 'are' : 'is'} doing HH ${weekLabel(date)} (${short(date)}).`;
  }).join('\n');
  shareOr({ text }, async () => { await navigator.clipboard.writeText(text); notify('Copied. Paste it in your group chat.'); });
};
$('backup').onclick = () => {
  const file = new File([JSON.stringify(state, null, 2)], `happy-hour-backup-${rota.todayISO()}.json`, { type: 'application/json' });
  shareOr({ files: [file] }, () => {
    const a = el('a', null, { href: URL.createObjectURL(file), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  });
};
$('restore').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  let data;
  try { data = rota.load(JSON.parse(await file.text())); } catch { notify('That isn’t a Happy Hour backup.'); return; }
  apply(() => rota.settle(data, rota.todayISO()), () => `Restored ${data.people.length} people.`);
};

function open() {
  if (rolling || $('dialog').open) return;
  try { state = rota.settle(state, rota.todayISO()); } catch { /* keep what we have */ }
  save();
  render();
}
let unreadable = false;
try {
  const raw = localStorage.getItem(KEY);
  state = raw ? rota.load(JSON.parse(raw)) : rota.create(rota.todayISO());
} catch {
  unreadable = true;
  try { localStorage.setItem(`${KEY}-unreadable`, localStorage.getItem(KEY)); } catch { /* nothing to keep */ }
  state = rota.create(rota.todayISO());
}
open();
if (unreadable) notify('Your saved list couldn’t be read. Restore a backup from More.');
document.addEventListener('visibilitychange', () => { if (!document.hidden) open(); });
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
