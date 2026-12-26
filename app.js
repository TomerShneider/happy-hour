import * as rota from './rota.js';

const $ = (id) => document.getElementById(id);
const KEY = 'happy-hour-v2';
const BACKUP = 'happy-hour-backup';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let state;
let before = null; // for Undo
let tab = 'hh';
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

// Runs the names past in line order and stops on the pick. The result is already decided.
function reel(target, text, line) {
  const passing = [];
  while (line.length && passing.length < 14) passing.push(...line);
  const rows = [...passing.slice(0, 14).reverse(), text];
  const track = el('span', null, { className: 'track' });
  track.append(...rows.map((r) => el('span', r)));
  target.replaceChildren(track);
  target.classList.add('reel');
  const h = target.clientHeight;
  return track.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${-h * (rows.length - 1)}px)` }], { duration: 1500, easing: 'cubic-bezier(.15,.75,.2,1)', fill: 'forwards' }).finished;
}

function renderSlots() {
  const slots = [];
  for (let i = 0; i < rota.PLAN_AHEAD; i++) {
    const date = rota.slotDate(state, i);
    const slot = state.plan[i];
    const box = el('article', null, { className: i ? 'card' : 'card lead' });
    const top = el('p', null, { className: 'when' });
    top.append(el('b', cap(weekLabel(date))), el('span', fmt(date, { weekday: 'long', day: 'numeric', month: 'short' })));
    box.append(top);
    const who = el('p', null, { className: 'who' });
    const links = el('div', null, { className: 'links' });
    if (!slot) {
      who.textContent = 'Not rolled yet';
      who.classList.add('wait');
      box.append(who);
      if (i === state.plan.length) box.append(el('button', 'Roll', { className: 'main roll', onclick: () => doRoll(i) }));
    } else if (slot.off) {
      who.textContent = 'No HH';
      who.classList.add('wait');
      box.append(who);
      links.append(el('button', 'Put it back on', { onclick: () => apply((s) => rota.putBack(s, i), () => `HH is back on for ${short(date)}.`) }));
    } else {
      who.textContent = names(slot.hosts);
      const alone = slot.hosts.length === 1 && rota.person(state, slot.hosts[0]).type === 'mandatory';
      box.append(who, el('p', alone ? 'is doing HH alone, no partner is available' : slot.hosts.length > 1 ? 'are doing HH' : 'is doing HH', { className: 'does' }));
      links.append(
        el('button', 'Can’t make it', { onclick: () => openChange(i) }),
        el('button', 'No HH', { onclick: () => apply((s) => rota.callOff(s, i), () => `No HH on ${short(date)}. ${names(slot.hosts)} moved to the next one.`) }),
      );
      if (slot.line) links.append(el('button', slot.hosts.length > 1 ? 'Why them?' : `Why ${name(slot.hosts[0])}?`, { onclick: () => openWhy(i) }));
    }
    if (links.children.length) box.append(links);
    slots.push(box);
  }
  $('slots').replaceChildren(...slots);
  const later = state.plan.length >= rota.PLAN_AHEAD ? rota.forecast(state, 4).filter((w) => w.hosts.length) : [];
  $('later').hidden = !later.length;
  $('later-list').replaceChildren(...later.map((w) => {
    const li = el('li', null, { className: 'row' });
    li.append(el('b', names(w.hosts)), el('span', short(w.date)));
    return li;
  }));
}
function lastBackup() { try { return localStorage.getItem(BACKUP); } catch { return null; } }
function backedUp() { try { localStorage.setItem(BACKUP, rota.todayISO()); } catch { /* the reminder just stays */ } }

async function doRoll(i) {
  if (rolling) return;
  let next;
  try { next = rota.roll(rota.settle(state, rota.todayISO())); } catch (err) { notify(err.message); return; }
  notify('');
  before = null;
  state = next;
  const saved = save();
  const target = $('slots').children[i]?.querySelector('.who');
  const slot = state.plan[state.plan.length - 1];
  if (target && !calm.matches) {
    rolling = true;
    document.querySelector('.roll').disabled = true;
    target.classList.remove('wait');
    try { await reel(target, names(slot.hosts), slot.line.map((x) => name(x.id))); } finally { rolling = false; }
  }
  render();
  if (!saved) notify('This phone isn’t letting the app save. Changes will be lost when you close it.');
}

function openWhy(i) {
  const slot = state.plan[i];
  const date = rota.slotDate(state, i);
  const line = slot.line.filter((x) => rota.person(state, x.id));
  const first = line[0] && rota.person(state, line[0].id);
  const body = [el('p', 'Fewest turns goes first. If that’s a tie, whoever is further ahead in line. Nobody goes two weeks in a row if someone else can. Nothing is random.', { className: 'help' })];
  if (slot.byHand) body.push(el('p', 'You chose who takes this week. This is how the line stood.'));
  else if (first && !slot.hosts.includes(first.id)) {
    body.push(el('p', slot.kept != null && rota.person(state, slot.kept)
      ? `${name(slot.kept)} already had this week and kept it. Their partner was the next mandatory person who fits.`
      : `${first.name} is first in line but has no partner available on equal turns, so a solo person goes now.`));
  } else if (slot.hosts.length > 1) body.push(el('p', `${name(slot.hosts[1])} is the partner: a mandatory person near the front of the line who has hosted with ${name(slot.hosts[0])} the least.`));
  const list = el('ol', null, { className: 'group' });
  list.append(...line.map((x) => {
    const p = rota.person(state, x.id);
    const li = el('li', null, { className: slot.hosts.includes(x.id) ? 'row picked' : 'row' });
    const past = state.history.filter((h) => h.hosts.some((y) => y.id === x.id)).at(-1);
    const earlier = state.plan.slice(0, i).some((w) => w.hosts.includes(x.id));
    const left = el('span');
    left.append(el('b', p.name), el('small', [p.type === 'mandatory' ? 'Mandatory' : 'Extra', x.due ? 'back from a postponement' : earlier ? 'already up before this' : past ? `last did ${short(past.date)}` : 'hasn’t done one yet'].join(', ')));
    li.append(left, el('span', x.n === 1 ? '1 turn' : `${x.n} turns`));
    return li;
  }));
  body.push(list);
  if (line.some((x) => rota.person(state, x.id).base > 0)) body.push(el('p', 'People who joined later started level with the others, so their turns include that head start.', { className: 'help' }));
  openDialog(`Why ${names(slot.hosts)}, ${short(date)}`, ...body);
  $('dialog-close').textContent = 'Close';
}

function render() {
  for (const t of ['hh', 'people', 'more']) $(`tab-${t}`).hidden = t !== tab;
  for (const b of document.querySelectorAll('nav button')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');

  const any = state.people.length > 0;
  $('empty').hidden = any;
  $('slots').hidden = !any;
  renderSlots();
  const saved = lastBackup();
  $('nudge').hidden = state.people.length < 3 || (saved && rota.dayNumber(rota.todayISO()) - rota.dayNumber(saved) < 30);
  $('last-backup').textContent = saved ? `Last backup: ${short(saved)}.` : 'No backup saved yet.';
  $('share').hidden = !state.plan.some((w) => w.hosts.length);

  $('people-box').hidden = !any;
  const planned = new Map();
  state.plan.forEach((w, i) => w.hosts.forEach((id) => { if (!planned.has(id)) planned.set(id, i); }));
  const rest = state.people.filter((p) => !planned.has(p.id));
  const order = rota.line(state, state.plan.length).filter((p) => !planned.has(p.id));
  const waiting = rest.filter((p) => !order.includes(p));
  const list = [...[...planned.keys()].map((id) => rota.person(state, id)), ...order, ...waiting];
  $('people').replaceChildren(...list.map((p) => {
    const li = el('li');
    const row = el('button', null, { className: 'row', onclick: () => openPerson(p) });
    const left = el('span');
    const status = planned.has(p.id) ? `HH ${short(rota.slotDate(state, planned.get(p.id)))}` : p.away ? `Away until ${short(p.away)}` : p.back && p.back > state.start ? `Postponed to ${short(p.back)}` : '';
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
  $('history').hidden = !state.history.length;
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
  $('dialog-close').textContent = 'Cancel';
  $('dialog-body').replaceChildren(...body);
  $('dialog').showModal();
  $('dialog-title').focus();
  $('dialog').scrollTop = 0;
}
function openChange(i) {
  const { hosts } = state.plan[i];
  if (hosts.length === 1) { openChangeFor(i, hosts[0]); return; }
  openDialog('Who can’t make it?', ...hosts.map((id) => el('button', name(id), { onclick: () => { $('dialog').close(); openChangeFor(i, id); } })));
}
const has = (i) => `${names(state.plan[i].hosts)} ${state.plan[i].hosts.length > 1 ? 'have' : 'has'} ${short(rota.slotDate(state, i))}`;
function openChangeFor(i, id) {
  const body = [el('p', 'Postpone to', { className: 'label' })];
  for (const weeks of [1, 2, 3]) {
    const to = rota.slotDate(state, i + weeks);
    body.push(el('button', `${cap(weekLabel(to))}, ${short(to)}`, { onclick: () => {
      $('dialog').close();
      apply((s) => rota.postpone(s, i, id, weeks), () => `${name(id)} moved to ${short(to)}. ${has(i)}.`);
    } }));
  }
  const others = rota.replacements(state, i, id);
  if (others.length) {
    const select = el('select');
    select.setAttribute('aria-label', 'Who takes it instead');
    select.append(el('option', 'Choose someone', { value: '' }), ...others.map((p) => el('option', p.name, { value: p.id })));
    select.onchange = () => {
      $('dialog').close();
      const other = +select.value;
      apply((s) => rota.replace(s, i, id, other), () => {
        const at = state.plan.findIndex((w) => w.hosts.includes(id));
        return `${has(i)}. ${name(id)} ${at < 0 ? 'is next in line' : `now has ${short(rota.slotDate(state, at))}`}.`;
      });
    };
    body.push(el('p', 'Or give this turn to', { className: 'label' }), select);
  }
  openDialog(`${name(id)} can’t do ${short(rota.slotDate(state, i))}`, ...body);
}
function openPerson(p) {
  const input = el('input', null, { value: p.name, maxLength: 30, autocomplete: 'off' });
  input.setAttribute('aria-label', 'Name');
  const pick = document.querySelector('#add .pick').cloneNode(true);
  for (const r of pick.querySelectorAll('input')) { r.name = 'edit-type'; r.checked = r.value === p.type; }
  const away = el('input', null, { type: 'date', value: p.away ?? '', min: rota.todayISO() });
  const awayRow = el('label', 'Away until', { className: 'field' });
  awayRow.append(away);
  const body = [input, pick, awayRow, el('p', 'Set this for vacation or sick leave. They’re skipped through that day and catch up later.', { className: 'help' }), el('button', 'Save', { className: 'main', onclick: () => {
    const type = pick.querySelector('input:checked').value;
    $('dialog').close();
    const until = away.value || null;
    apply((s) => {
      if (until && until < rota.todayISO()) throw new Error('Pick today or a later date.');
      const out = rota.editPerson(s, p.id, input.value, type);
      return until === (p.away ?? null) ? out : rota.setAway(out, p.id, until);
    }, () => `Saved ${name(p.id)}.`);
  } })];
  if (p.back && !state.plan.some((w) => w.hosts.includes(p.id))) body.push(el('button', 'Cancel postponement', { onclick: () => { $('dialog').close(); apply((s) => rota.cancelPostpone(s, p.id), () => `${p.name} is back in line.`); } }));
  body.push(el('button', 'Remove', { className: 'bad', onclick: () => { $('dialog').close(); apply((s) => rota.removePerson(s, p.id), () => `Removed ${p.name}.`); } }));
  openDialog(p.name, ...body);
}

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
  try { if (navigator.share && (!data.files || navigator.canShare?.(data))) await navigator.share(data); else await fallback(); return true; }
  catch (err) { if (err.name !== 'AbortError') notify('Sharing didn’t work on this device.'); return false; }
}
$('share').onclick = () => {
  const text = state.plan.map((w, i) => {
    const date = rota.slotDate(state, i);
    if (w.off) return `No HH ${weekLabel(date)} (${short(date)}).`;
    return `${names(w.hosts)} ${w.hosts.length > 1 ? 'are' : 'is'} doing HH ${weekLabel(date)} (${short(date)}).`;
  }).join('\n');
  shareOr({ text }, async () => { await navigator.clipboard.writeText(text); notify('Copied. Paste it in your group chat.'); });
};
$('backup').onclick = $('nudge-backup').onclick = async () => {
  const file = new File([JSON.stringify(state, null, 2)], `happy-hour-backup-${rota.todayISO()}.json`, { type: 'application/json' });
  const done = await shareOr({ files: [file] }, () => {
    const a = el('a', null, { href: URL.createObjectURL(file), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  });
  if (done) { backedUp(); render(); }
};
$('restore').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  let data;
  try { data = rota.load(JSON.parse(await file.text())); } catch { notify('That isn’t a Happy Hour backup.'); return; }
  backedUp();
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
