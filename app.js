import * as rota from './rota.js';

const $ = (id) => document.getElementById(id);
const KEY = 'happy-hour-v2';
const BACKUP = 'happy-hour-backup';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let state;
let before = null; // for Undo
let tab = 'hh';
let month = rota.todayISO().slice(0, 7); // the calendar month on screen
let who = 0; // calendar filter: a person's id, or 0 for everyone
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

let toastTimer;
// Shows a message above the navigation bar. It leaves by itself unless `keep` is set.
function notify(text, undo = false, keep = false) {
  clearTimeout(toastTimer);
  $('notice-text').textContent = text || '';
  $('undo').hidden = !undo;
  $('notice').hidden = !text;
  if (text && !keep) toastTimer = setTimeout(() => { $('notice').hidden = true; }, undo ? 10000 : 6000);
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
// Runs a change. `message` gets the new state and returns what to tell the user.
function apply(change, message, wholeSchedule = false) {
  try {
    const old = state;
    const settled = rota.settle(state, rota.todayISO());
    const next = change(settled);
    // When every HH moves to a new day, confirmations move along with it.
    const result = wholeSchedule ? { state: next, moved: [] } : rota.toldMoved(settled, next);
    state = result.state;
    before = old;
    const saved = save();
    render();
    if (!saved) notify('This phone isn’t letting the app save. Changes will be lost when you close it.', false, true);
    else {
      // Someone who already agreed to a date needs to hear about the new one.
      const tell = result.moved.map((m) => `Tell ${name(m.id)}: ${m.next ? `now ${short(m.next)}` : 'no HH date for now'}.`).join(' ');
      notify([message?.(), tell].filter(Boolean).join(' '), !!(message || tell), !!tell);
    }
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

// One button per host: tap once you've talked to them and they know.
function toldButtons(w, onChange) {
  const box = el('div', null, { className: 'told' });
  box.append(...w.hosts.map((id) => {
    const b = el('button');
    let knows = w.told.includes(id);
    const draw = () => {
      b.className = knows ? 'knows' : '';
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.700 2.700L16 9.500"/></svg>';
      b.append(el('span', knows ? `${name(id)} confirmed` : `Confirm ${name(id)}`));
      b.setAttribute('aria-pressed', String(knows));
    };
    b.onclick = () => { knows = !knows; draw(); apply((s) => rota.setTold(s, w.date, id, knows)); onChange?.(); };
    draw();
    return b;
  }));
  return box;
}
const agreed = (w) => w.hosts.length > 0 && w.told?.length === w.hosts.length;
function statusLabel(w) {
  if (w.date >= state.start && w.told.length) return agreed(w) ? 'Confirmed' : `${w.told.length} of ${w.hosts.length} confirmed`;
  return w.special && w.status === 'expected' ? (w.special.kind === 'set' ? 'Set' : 'Special') : STATUS[w.status];
}

function renderSlots() {
  const slots = [];
  for (let i = 0; i < rota.PLAN_AHEAD; i++) {
    const date = rota.slotDate(state, i);
    const slot = state.plan[i] ?? (state.dates[date]?.special && state.dates[date]);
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
      if (i === state.plan.length) {
        box.append(el('button', 'Roll', { className: 'main roll', onclick: () => doRoll(i) }));
        links.append(el('button', 'Set someone instead', { onclick: () => openSet(date) }));
      }
    } else if (slot.off) {
      who.textContent = 'No HH';
      who.classList.add('wait');
      box.append(who);
      links.append(el('button', 'Put it back on', { onclick: () => apply((s) => rota.putBack(s, i), () => `HH is back on for ${short(date)}.`) }));
    } else if (slot.special) {
      who.textContent = names(slot.hosts);
      const set = slot.special.kind === 'set';
      if (!set) box.append(el('p', slot.special.label, { className: 'occasion' }));
      box.append(who, el('p', `${slot.hosts.length > 1 ? 'are' : 'is'} doing ${set ? 'HH, set by you' : 'a special HH'}`, { className: 'does' }));
      links.append(el('button', set ? 'Change person' : 'Edit', { onclick: () => (set ? openSet(date) : openSpecial(date)) }), el('button', set ? 'Back to normal' : 'Cancel special', { onclick: () => endSpecial(date) }));
    } else {
      who.textContent = names(slot.hosts);
      const alone = slot.hosts.length === 1 && rota.person(state, slot.hosts[0]).type === 'mandatory';
      box.append(who, el('p', alone ? 'is doing HH alone, no partner is available' : slot.hosts.length > 1 ? 'are doing HH' : 'is doing HH', { className: 'does' }));
      links.append(
        el('button', 'Can’t make it', { onclick: () => openChange(i) }),
        el('button', 'Set someone', { onclick: () => openSet(date) }),
        el('button', 'No HH', { onclick: () => apply((s) => rota.callOff(s, i), () => `No HH on ${short(date)}. ${names(slot.hosts)} moved to the next one.`) }),
      );
      if (slot.line) box.querySelector('.does').append(el('button', 'Why?', { className: 'why', onclick: () => openWhy(i) }));
    }
    if (slot && !slot.off && slot.hosts.length) box.append(toldButtons({ date, hosts: slot.hosts, told: state.dates[date]?.told ?? [] }));
    if (links.children.length) box.append(links);
    slots.push(box);
  }
  $('slots').replaceChildren(...slots);
  const later = state.plan.length >= rota.PLAN_AHEAD
    ? rota.calendar(state, rota.slotDate(state, 5)).filter((w) => w.date >= rota.slotDate(state, 2) && w.date <= rota.slotDate(state, 5) && (w.off || w.hosts.length)) : [];
  $('later').hidden = !later.length;
  $('later-list').replaceChildren(...later.map((w) => {
    const li = el('li');
    const row = el('button', null, { className: 'row', onclick: () => (w.off || w.special ? openDay(w.date) : openMoveUp(w)) });
    const left = el('span');
    left.append(el('b', w.names.join(' & ') || 'No HH'));
    const small = [w.special?.label, w.told.length ? statusLabel(w) : ''].filter(Boolean).join(', ');
    if (small) left.append(el('small', small));
    row.append(left, el('span', short(w.date)));
    li.append(row);
    return li;
  }));
}
// Asks whether the last HH really happened. One at a time, oldest first.
function renderCheck() {
  const h = rota.toCheck(state)[0];
  $('check').hidden = !h;
  if (!h) return;
  const who = h.hosts.map((x) => x.name).join(' & ');
  const actions = el('div', null, { className: 'links' });
  actions.append(
    el('button', 'Yes', { className: 'yes', onclick: () => apply((s) => rota.confirmPast(s, h.date), () => `Great. ${who} did HH on ${short(h.date)}.`) }),
    el('button', 'Someone else', { onclick: () => openDay(h.date) }),
    el('button', 'No HH', { onclick: () => apply((s) => rota.setPast(s, h.date, []), () => {
      const left = h.hosts.filter((x) => !rota.person(state, x.id)).map((x) => x.name);
      return left.length ? `No turn counted. ${left.join(' & ')} already left the list, so add them again if they’re staying.` : `No turn counted. ${who} ${h.hosts.length > 1 ? 'are' : 'is'} next in line after the weeks already rolled.`;
    }) }),
  );
  $('check').replaceChildren(el('p', short(h.date), { className: 'when' }), el('h2', `Did ${who} do HH?`), actions);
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
  const slot = state.plan[i];
  if (target && !calm.matches) {
    rolling = true;
    document.querySelector('.roll').disabled = true;
    target.classList.remove('wait');
    try { await reel(target, names(slot.hosts), (slot.line ?? []).map((x) => name(x.id))); } finally { rolling = false; }
  }
  render();
  if (!saved) notify('This phone isn’t letting the app save. Changes will be lost when you close it.', false, true);
}

function openWhy(i) {
  const slot = state.plan[i];
  const date = rota.slotDate(state, i);
  const line = slot.line.filter((x) => rota.person(state, x.id));
  const first = line[0] && rota.person(state, line[0].id);
  const body = [el('p', 'Fewest turns goes first. If that’s a tie, whoever is further ahead in line. Nobody goes two weeks in a row if someone else can. Nothing is random.', { className: 'help' })];
  if (state.dates[date]?.told) body.push(el('p', 'Confirmed, so this date stays. This is how the line stood when it was planned.'));
  else if (slot.byHand) body.push(el('p', 'You chose who takes this week. This is how the line stood.'));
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
}

function render() {
  for (const t of ['hh', 'calendar', 'people', 'more']) $(`tab-${t}`).hidden = t !== tab;
  for (const b of document.querySelectorAll('nav button')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');

  const any = state.people.length > 0;
  $('empty').hidden = any;
  renderCheck();
  $('slots').hidden = $('special').hidden = !any;
  renderSlots();
  const saved = lastBackup();
  $('nudge').hidden = state.people.length < 3 || (saved && rota.dayNumber(rota.todayISO()) - rota.dayNumber(saved) < 30);
  $('last-backup').textContent = saved ? `Last backup: ${short(saved)}.` : 'No backup saved yet.';
  $('share').hidden = !state.plan.slice(0, rota.PLAN_AHEAD).some((w) => w.hosts.length);

  $('people-box').hidden = !any;
  $('people-empty').hidden = any;
  const planned = new Map();
  state.plan.forEach((w, i) => w.hosts.forEach((id) => { if (!planned.has(id)) planned.set(id, i); }));
  const rest = state.people.filter((p) => !planned.has(p.id));
  const order = rota.line(state, state.plan.length).filter((p) => !planned.has(p.id));
  const waiting = rest.filter((p) => !order.includes(p));
  const list = [...[...planned.keys()].map((id) => rota.person(state, id)), ...order, ...waiting];
  $('people').replaceChildren(...list.map((p) => {
    const li = el('li');
    const row = el('button', null, { className: 'row person', onclick: () => openPerson(p) });
    const initials = el('span', p.name.split(/\s+/).slice(0, 2).map((x) => [...x][0]).join('').toUpperCase(), { className: `avatar ${p.type}` });
    initials.setAttribute('aria-hidden', 'true');
    const left = el('span', null, { className: 'info' });
    const day = planned.has(p.id) ? rota.slotDate(state, planned.get(p.id)) : '';
    const status = day ? `HH ${short(day)}${state.dates[day]?.told?.includes(p.id) ? ', confirmed' : ''}` : p.away ? `Away until ${short(p.away)}` : p.back && p.back > state.start ? `Postponed to ${short(p.back)}` : '';
    const change = p.leaves ? `last HH ${short(p.leaves)}` : p.becomesExtra ? `extra after ${short(p.becomesExtra)}` : '';
    left.append(el('b', p.name), el('small', [p.type === 'mandatory' ? 'Mandatory' : 'Extra', change || status].filter(Boolean).join(', ')));
    const n = rota.hosted(state, p.id);
    row.append(initials, left, el('span', n === 1 ? '1 time' : `${n} times`));
    li.append(row);
    return li;
  }));

  $('start').value = state.start;
  $('start').min = rota.todayISO();
  $('every').value = state.everyWeeks;
  renderCalendar();
}

// Pop-ups slide with plain transforms, which the phone's graphics chip handles on its own.
// The dialog stays open until the slide out has finished.
const SLIDE_OUT = 280;
const closing = new Map();
// iPhone halves the frame rate in Low Power Mode. A long slide looks choppy then, so
// pop-ups switch to a short move with a fade. Checked at start, on return, and on each opening.
const SLOW = 'happy-hour-slow';
try { document.documentElement.classList.toggle('slow', localStorage.getItem(SLOW) === '1'); } catch { /* measured shortly */ }
let measuring = false;
function measureFrames() {
  if (measuring) return;
  measuring = true;
  const gaps = [];
  let before = 0;
  const tick = (now) => {
    if (before) gaps.push(now - before);
    before = now;
    if (gaps.length < 13) { requestAnimationFrame(tick); return; }
    measuring = false;
    const slow = gaps.sort((a, b) => a - b)[6] > 25;
    try { localStorage.setItem(SLOW, slow ? '1' : ''); } catch { /* measured again next time */ }
    const set = () => (document.querySelector('dialog[open]') ? setTimeout(set, 400) : document.documentElement.classList.toggle('slow', slow));
    set();
  };
  requestAnimationFrame(tick);
}
function openSheet(sheet) {
  clearTimeout(closing.get(sheet));
  closing.delete(sheet);
  const panel = sheet.querySelector('.panel');
  if (!sheet.open) {
    sheet.showModal();
    sheet.scrollTop = 0; // the browser may scroll to the title while it is still off screen
    panel.scrollTop = 0;
    // Let the phone draw the pop-up first, so the slide itself has nothing left to do.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (sheet.open && !closing.has(sheet)) sheet.classList.add('up');
      measureFrames();
    }));
    return;
  }
  panel.scrollTop = 0;
  sheet.classList.add('up');
}
function closeSheet(sheet = $('dialog')) {
  if (!sheet.open || closing.has(sheet)) return;
  document.activeElement?.blur();
  sheet.classList.remove('up');
  closing.set(sheet, setTimeout(() => { closing.delete(sheet); sheet.close(); }, calm.matches ? 0 : SLIDE_OUT));
}
function openDialog(title, ...body) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...body);
  openSheet($('dialog'));
}
function openChange(i) {
  const { hosts } = state.plan[i];
  if (hosts.length === 1) { openChangeFor(i, hosts[0]); return; }
  openDialog('Who can’t make it?', ...hosts.map((id) => el('button', name(id), { onclick: () => { closeSheet(); openChangeFor(i, id); } })));
}
const has = (i) => `${names(state.plan[i].hosts)} ${state.plan[i].hosts.length > 1 ? 'have' : 'has'} ${short(rota.slotDate(state, i))}`;
function openChangeFor(i, id) {
  const options = rota.postponeOptions(state, i, id);
  const body = options.length ? [el('p', 'Postpone to', { className: 'label' })] : [];
  for (const { weeks, date: to, swapWith } of options) {
    body.push(el('button', `${cap(weekLabel(to))}, ${short(to)}${swapWith ? `, swap with ${name(swapWith)}` : ''}`, { onclick: () => {
      closeSheet();
      apply((s) => rota.postpone(s, i, id, weeks), () => `${name(id)} moved to ${short(to)}. ${has(i)}.`);
    } }));
  }
  const others = rota.replacements(state, i, id);
  if (others.length) {
    const select = el('select');
    select.setAttribute('aria-label', 'Who takes it instead');
    select.append(el('option', 'Choose someone', { value: '' }), ...others.map((p) => el('option', p.name, { value: p.id })));
    select.onchange = () => {
      closeSheet();
      const other = +select.value;
      apply((s) => rota.replace(s, i, id, other), () => {
        const at = state.plan.findIndex((w) => w.hosts.includes(id));
        return `${has(i)}. ${name(id)} ${at < 0 ? 'is next in line' : `now has ${short(rota.slotDate(state, at))}`}.`;
      });
    };
    body.push(el('p', 'Or give this turn to', { className: 'label' }), select);
  }
  if (!body.length) body.push(el('p', 'Nobody else of the same service type is free that week. You can cancel this HH instead.'));
  openDialog(`${name(id)} can’t do ${short(rota.slotDate(state, i))}`, ...body);
}
function openPerson(p) {
  const input = el('input', null, { value: p.name, maxLength: 30, autocomplete: 'off' });
  input.setAttribute('aria-label', 'Name');
  const pick = document.querySelector('#add .pick').cloneNode(true);
  for (const r of pick.querySelectorAll('input')) { r.name = 'edit-type'; r.checked = r.value === p.type; }
  const away = el('input', null, { type: 'date', value: p.away ?? '', min: rota.todayISO() });
  const awayRow = el('label', 'Away until', { className: 'field' });
  const box = el('span', null, { className: 'datebox' });
  const icon = document.querySelector('nav [data-tab=calendar] svg').cloneNode(true);
  const mark = () => box.classList.toggle('empty', !away.value);
  away.oninput = away.onchange = mark;
  mark();
  box.append(away, icon);
  awayRow.append(box);
  const body = [...putNow(p), input, pick, awayRow, el('p', 'Set this for vacation or sick leave. They’re skipped through that day and catch up later.', { className: 'help' }), el('button', 'Save', { className: 'main', onclick: () => {
    const type = pick.querySelector('input:checked').value;
    closeSheet();
    const until = away.value || null;
    apply((s) => {
      if (until && until < rota.todayISO()) throw new Error('Pick today or a later date.');
      const out = rota.editPerson(s, p.id, input.value, type);
      return until === (p.away ?? null) ? out : rota.setAway(out, p.id, until);
    }, () => `Saved ${name(p.id)}.`);
  } })];
  if (p.back && !state.plan.some((w) => w.hosts.includes(p.id))) body.push(el('button', 'Cancel postponement', { onclick: () => { closeSheet(); apply((s) => rota.cancelPostpone(s, p.id), () => `${p.name} is back in line.`); } }));
  body.push(el('button', 'Remove', { className: 'remove', onclick: () => { closeSheet(); apply((s) => rota.removePerson(s, p.id), () => `Removed ${p.name}.`); } }));
  openDialog(p.name, ...body);
}

// --- Calendar ---
const monthName = (m) => fmt(`${m}-01`, { month: 'long', year: 'numeric' });
const monthEnd = (m) => { const [y, n] = m.split('-').map(Number); return rota.toISO(Date.UTC(y, n, 0) / 864e5); };
const addMonths = (m, k) => { const [y, n] = m.split('-').map(Number); return new Date(Date.UTC(y, n - 1 + k, 1)).toISOString().slice(0, 7); };
const lastMonth = () => addMonths(rota.todayISO().slice(0, 7), 12);
const STATUS = { done: 'Done', check: 'To check', planned: 'Planned', expected: 'Expected', off: '', missed: '', empty: '' };
const EARLIEST = 24; // months back that can be filled in
const title = (w) => w.names.join(' & ') || (w.status === 'off' ? 'No HH' : w.status === 'missed' ? 'Not recorded' : w.status === 'empty' ? 'Add who did it' : 'Nobody available');

const hebrew = (() => { try { return new Intl.DateTimeFormat('en-u-ca-hebrew', { month: 'long', day: 'numeric', timeZone: 'UTC' }); } catch { return null; } })();
function holiday(iso) {
  if (!hebrew) return '';
  const parts = Object.fromEntries(hebrew.formatToParts(new Date(rota.dayNumber(iso) * 864e5)).map((p) => [p.type, p.value]));
  const d = +parts.day;
  if (/^Tish/.test(parts.month)) return d <= 2 ? 'Rosh Hashanah' : d === 9 || d === 10 ? 'Yom Kippur' : d >= 14 && d <= 22 ? 'Sukkot' : '';
  if (/^Elul/.test(parts.month)) return d === 29 ? 'Rosh Hashanah eve' : '';
  if (/^Nis/.test(parts.month)) return d === 14 ? 'Passover eve' : d >= 15 && d <= 21 ? 'Passover' : '';
  if (/^Siv/.test(parts.month)) return d === 5 ? 'Shavuot eve' : d === 6 ? 'Shavuot' : '';
  return '';
}

function renderCalendar() {
  if (tab !== 'calendar') return;
  const today = rota.todayISO();
  if (who && !rota.person(state, who)) who = 0;
  $('who').replaceChildren(el('option', 'Everyone', { value: 0 }), ...[...state.people].sort((a, b) => a.name.localeCompare(b.name)).map((p) => el('option', p.name, { value: p.id })));
  $('who').value = who;
  $('who').hidden = !state.people.length;
  const all = rota.calendar(state, monthEnd(who ? lastMonth() : month));
  const list = who ? all.filter((w) => w.hosts.includes(who))
    : [...all.filter((w) => w.date.startsWith(month)), ...(state.people.length ? rota.emptyPast(state, `${month}-01`, monthEnd(month)) : [])].sort((a, b) => a.date.localeCompare(b.date));
  $('month').hidden = !!who;
  $('days').hidden = !list.length;
  $('days-empty').hidden = list.length > 0;
  $('days-empty').textContent = !state.people.length ? 'Add people first, and their dates show up here.' : who ? `${name(who)} has no dates in the coming year.` : 'No HHs this month.';

  if (!who) {
    $('month-name').textContent = monthName(month);
    $('prev').disabled = month <= addMonths(today.slice(0, 7), state.people.length ? -EARLIEST : 0);
    $('next').disabled = month >= lastMonth();
    const byDate = new Map(list.map((w) => [w.date, w]));
    const cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => el('span', d, { className: 'dow' }));
    const lead = (rota.dayNumber(`${month}-01`) + 4) % 7;
    for (let i = 0; i < lead; i++) cells.push(el('span'));
    for (let d = 1; d <= +monthEnd(month).slice(8); d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const w = byDate.get(iso);
      const cell = el(w ? 'button' : 'span', d, { className: `day ${w ? w.status : ''} ${w && w.date >= state.start && agreed(w) ? 'agreed' : ''} ${w?.special ? 'special' : ''} ${iso === today ? 'today' : ''}` });
      if (w) { cell.setAttribute('aria-label', `${short(iso)}: ${title(w)}${statusLabel(w) ? `, ${statusLabel(w)}` : ''}`); cell.onclick = () => openDay(iso); }
      cells.push(cell);
    }
    $('grid').replaceChildren(...cells);
  }

  const next = who ? list.find((w) => w.date >= today) : null;
  $('days').replaceChildren(...list.map((w) => {
    const li = el('li');
    const row = el('button', null, { className: `row entry ${w.status} ${w.date >= state.start && agreed(w) ? 'agreed' : ''} ${w.special && w.status === 'expected' ? 'fixed' : ''}`, onclick: () => openDay(w.date) });
    const date = el('span', null, { className: 'date' });
    date.append(el('b', fmt(w.date, { day: 'numeric' })), el('small', fmt(w.date, who ? { month: 'short', year: '2-digit' } : { weekday: 'short' })));
    const text = el('span', null, { className: 'text' });
    text.append(el('b', title(w)));
    const extra = [w === next ? 'Next turn' : '', w.date >= today ? holiday(w.date) : '', w.special?.label, w.note, w.song && (w.date < state.start ? 'Song' : 'Song ready')].filter(Boolean).join(', ');
    if (extra) text.append(el('small', extra));
    row.append(date, text, el('span', statusLabel(w), { className: 'status' }));
    li.append(row);
    return li;
  }));

  const open = list.filter((w) => w.status === 'expected');
  const locked = !who && state.plan.some((w, i) => w.locked && rota.slotDate(state, i).startsWith(month));
  $('days-help').hidden = !open.length;
  $('days-help').textContent = 'Expected dates can still change. Tap one to set or cancel it.';
  $('month-actions').hidden = !!who || !list.some((w) => w.status !== 'empty');
  $('lock').hidden = !list.some((w) => w.status === 'expected' || (w.status === 'planned' && !w.locked));
  $('lock').textContent = `Lock ${fmt(`${month}-01`, { month: 'long' })}`;
  $('unlock').hidden = !locked;
}

// Pickers for who hosts: one person, or two.
function hostPickers(ids) {
  const people = [...state.people].sort((a, b) => a.name.localeCompare(b.name));
  const make = (label, none, value) => {
    const s = el('select');
    s.setAttribute('aria-label', label);
    s.append(el('option', none, { value: '' }), ...people.map((p) => el('option', p.name, { value: p.id })));
    s.value = value ?? '';
    return s;
  };
  const a = make('Who', 'Choose someone', ids[0]);
  const b = make('Together with', 'Alone', ids[1]);
  return { nodes: [a, el('p', 'Together with', { className: 'label' }), b], ids: () => [a.value, b.value].filter(Boolean).map(Number) };
}
// Pickers for a past HH. These also take someone who isn't on the list any more.
function pastPickers(hosts) {
  const LEFT = 'left';
  const gone = hosts.filter((h) => h.id != null && !rota.person(state, h.id));
  const people = [...state.people, ...gone].sort((a, b) => a.name.localeCompare(b.name));
  const make = (label, none, h) => {
    const s = el('select');
    s.setAttribute('aria-label', label);
    s.append(el('option', none, { value: '' }), ...people.map((p) => el('option', p.name, { value: p.id })), el('option', 'Someone not on the list…', { value: LEFT }));
    s.value = !h ? '' : h.id ?? LEFT;
    const typed = el('input', null, { value: h && h.id == null ? h.name : '', maxLength: 30, placeholder: 'Their name', autocomplete: 'off', hidden: s.value !== LEFT });
    typed.setAttribute('aria-label', `${label}: name`);
    s.onchange = () => { typed.hidden = s.value !== LEFT; };
    const get = () => {
      if (s.value !== LEFT) return s.value ? +s.value : null;
      const text = typed.value.trim();
      return state.people.find((p) => p.name.toLowerCase() === text.toLowerCase())?.id ?? (text || null);
    };
    return { nodes: [s, typed], get };
  };
  const a = make('Who', 'Choose someone', hosts[0]);
  const b = make('Together with', 'Alone', hosts[1]);
  return { nodes: [...a.nodes, el('p', 'Together with', { className: 'label' }), ...b.nodes], hosts: () => [a.get(), b.get()].filter((x) => x != null) };
}
// The part of the date page for a week that has passed.
function pastEditor(w) {
  const { date } = w;
  const entry = state.history.find((h) => h.date === date);
  const pick = pastPickers(entry?.hosts ?? []);
  const older = date < rota.trackedFrom(state) || !!entry?.uncounted;
  const counts = el('input', null, { type: 'checkbox', checked: entry ? !entry.uncounted : !older });
  const countRow = el('label', 'Counts as a turn', { className: 'field' });
  countRow.append(counts);
  const day = el('input', null, { type: 'date', value: date, max: rota.toISO(rota.dayNumber(state.start) - 1) });
  const dayRow = el('label', 'Date', { className: 'field' });
  dayRow.append(day);
  const error = el('p', null, { className: 'bad', hidden: true });
  error.setAttribute('role', 'alert');
  const nodes = [el('p', 'Who did it?', { className: 'label' }), ...pick.nodes];
  if (!entry) nodes.push(dayRow);
  if (!entry?.special) nodes.push(countRow);
  if (older) nodes.push(el('p', 'Weeks from before you used the app don’t count unless you turn this on, so the order stays as it is.', { className: 'help' }));
  nodes.push(error, el('button', 'Save', { className: 'main', onclick: () => {
    const hosts = pick.hosts();
    const to = entry ? date : day.value;
    const problem = !hosts.length ? 'Choose who did it.' : String(hosts[0]).toLowerCase() === String(hosts[1]).toLowerCase() ? 'Choose two different people.'
      : !to || to >= state.start || to > rota.todayISO() ? 'Pick a date that has passed.'
        : to !== date && state.history.some((h) => h.date === to) ? `${short(to)} already has an HH.` : '';
    error.textContent = problem;
    error.hidden = !problem;
    if (problem) return;
    closeSheet();
    month = to.slice(0, 7);
    apply((s) => rota.setPast(to === date ? s : rota.clearPast(s, date), to, hosts, entry?.special ? undefined : counts.checked), () => {
      const who = state.history.find((h) => h.date === to).hosts.map((h) => h.name).join(' & ');
      return `Saved ${who} for ${short(to)}. ${counts.checked ? 'Turn counts are updated.' : 'It doesn’t count as a turn.'}`;
    });
  } }));
  const act = (text, change, message, props = {}) => el('button', text, { ...props, onclick: () => { closeSheet(); apply(change, () => message); } });
  if (w.status !== 'off') nodes.push(act('No HH that day', (s) => rota.setPast(s, date, []), `Saved. No HH on ${short(date)}.`));
  if (entry || w.status === 'off') nodes.push(act('Clear this week', (s) => rota.clearPast(s, date), `${short(date)} is empty again.`, { className: 'remove' }));
  return nodes;
}
function openDay(date) {
  const w = rota.calendar(state, date).find((x) => x.date === date) ?? rota.emptyPast(state, date, date)[0];
  if (!w) return;
  const past = date < state.start;
  const close = (fn) => () => { closeSheet(); fn(); };
  const button = (text, fn, props = {}) => el('button', text, { ...props, onclick: close(fn) });
  const body = [];
  const tag = !past && holiday(date);
  if (tag) body.push(el('p', `This is ${tag}.`, { className: 'help' }));
  if (!past || w.names.length) body.push(el('p', `${title(w)}${w.status === 'expected' && !w.special ? ', expected' : ''}`, { className: 'big' }));

  if (w.special?.label) body.push(el('p', `${w.special.label}${w.special.counts ? '' : ', extra turn'}`, { className: 'occasion' }));
  if (!past && w.hosts.length) body.push(el('p', 'Talked to them?', { className: 'label' }), toldButtons(w));
  if (w.names.length || w.song) body.push(w.song ? button('View song', () => openSong(date), { className: 'choice' }) : button('Add song', () => editSong(date)));
  if (past) {
    body.push(...pastEditor(w));
  } else if (w.special) {
    const set = w.special.kind === 'set';
    body.push(button(set ? 'Change who does it' : 'Edit special HH', () => (set ? openSet(date) : openSpecial(date))), button(set ? 'Back to normal order' : 'Cancel special HH', () => endSpecial(date)));
  } else if (w.index != null) {
    const i = w.index;
    if (w.off) body.push(button('Put it back on', () => apply((s) => rota.putBack(s, i), () => `HH is back on for ${short(date)}.`)));
    else {
      body.push(button('Someone can’t make it', () => openChange(i)), button('Set someone', () => openSet(date)));
      if (state.plan[i].line) body.push(button('Why them?', () => openWhy(i)));
      body.push(button('No HH that day', () => apply((s) => rota.callOff(s, i), () => `No HH on ${short(date)}. Everyone after it moved back.`)));
    }
  } else if (w.off) body.push(button('Put it back on', () => apply((s) => rota.block(s, date, false), () => `HH is back on for ${short(date)}.`)));
  else {
    const pick = hostPickers(w.hosts);
    const chosen = !!state.dates[date]?.hosts && !state.dates[date].held;
    body.push(el('p', 'Set who does it', { className: 'label' }), ...pick.nodes,
      button('Set for this date', () => apply((s) => rota.choose(s, date, pick.ids()), () => {
        const also = rota.otherTurns(state, date, pick.ids()).map(short);
        return `${names(pick.ids())} set for ${short(date)}. ${also.length ? `They also still have ${also.join(' and ')}, because it’s confirmed or special.` : 'The other dates were adjusted.'}`;
      }), { className: 'main' }));
    if (chosen) body.push(button('Go back to the normal order', () => apply((s) => rota.choose(s, date, null), () => 'Back to the normal order.')));
    body.push(button('No HH that day', () => apply((s) => rota.block(s, date, true), () => `No HH on ${short(date)}. Everyone after it moves back.`)));
  }
  if (!past && !w.special) body.push(button('Make it a special HH', () => openSpecial(date)));
  const note = el('input', null, { value: w.note, maxLength: 120, placeholder: 'Theme, what to bring…', autocomplete: 'off' });
  note.setAttribute('aria-label', 'Note');
  body.push(el('p', 'Note', { className: 'label' }), note, button('Save note', () => apply((s) => rota.setNote(s, date, note.value), () => 'Note saved.')));
  openDialog(fmt(date, { weekday: 'long', day: 'numeric', month: 'long' }), ...body);
}

// --- Special HH ---
const OCCASIONS = [['extra', 'Became extra'], ['farewell', 'Farewell'], ['birthday', 'Birthday'], ['other', 'Something else']];
function openSpecial(date) {
  const until = rota.slotDate(state, 26);
  const upcoming = rota.calendar(state, until).filter((w) => w.date >= state.start);
  const old = date && upcoming.find((w) => w.date === date && w.special);
  const label = (text) => el('p', text, { className: 'label' });
  const select = (name, options, value) => {
    const s = el('select');
    s.setAttribute('aria-label', name);
    s.append(...options.map(([v, t]) => el('option', t, { value: v })));
    s.value = value;
    return s;
  };
  const people = [...state.people].sort((a, b) => a.name.localeCompare(b.name)).map((p) => [p.id, p.name]);

  const hosts = el('div', null, { className: 'stack' });
  const addHost = (id = '') => { const s = select('Who', [['', 'Choose someone'], ...people], id); s.onchange = explain; hosts.append(s); };
  const more = el('button', 'Add another person', { className: 'quiet', onclick: () => { addHost(); more.hidden = hosts.children.length >= 4; } });
  const ids = () => [...hosts.children].map((s) => +s.value).filter(Boolean);

  const kind = select('Occasion', OCCASIONS, old && old.special.kind !== 'set' ? old.special.kind : 'extra');
  const custom = el('input', null, { value: old?.special.kind === 'other' ? old.special.label : '', maxLength: 40, placeholder: 'What’s the occasion?', autocomplete: 'off' });
  custom.setAttribute('aria-label', 'Occasion');
  const when = select('Date', upcoming.map((w) => [w.date, `${short(w.date)}: ${title(w)}`]), date ?? state.start);
  const counts = el('input', null, { type: 'checkbox', checked: old ? old.special.counts : true });
  const countRow = el('label', 'Counts as their turn', { className: 'field' });
  countRow.append(counts);
  const effect = el('p', null, { className: 'help' });
  const error = el('p', null, { className: 'bad', hidden: true });
  error.setAttribute('role', 'alert');
  function explain() {
    error.hidden = true;
    custom.hidden = kind.value !== 'other';
    const who = ids().length ? names(ids()) : 'They';
    effect.textContent = kind.value === 'extra' ? `After this HH, ${who === 'They' ? 'they' : who} will host solo as extra.`
      : kind.value === 'farewell' ? `After this HH, ${who === 'They' ? 'they' : who} will be taken off the list.` : '';
    effect.hidden = !effect.textContent;
  }
  kind.onchange = explain;
  if (old) old.hosts.forEach((id) => addHost(id)); else addHost();
  explain();

  const save = el('button', old ? 'Save changes' : 'Set special HH', { className: 'main', onclick: () => {
    const problem = !ids().length ? 'Choose who it’s for.' : kind.value === 'other' && !custom.value.trim() ? 'Type what the occasion is.' : '';
    error.textContent = problem;
    error.hidden = !problem;
    if (problem) return;
    const chosen = ids();
    const to = when.value;
    const text = kind.value === 'other' ? custom.value : OCCASIONS.find(([k]) => k === kind.value)[1];
    closeSheet();
    apply((s) => rota.addSpecial(old && to !== old.date ? rota.cancelSpecial(s, old.date) : s, to, chosen, { kind: kind.value, label: text, counts: counts.checked }),
      () => `${names(chosen)} ${chosen.length > 1 ? 'have' : 'has'} ${short(to)}: ${text.trim()}. The other dates were adjusted.`);
  } });
  openDialog(old ? 'Edit special HH' : 'Special HH', label('Who'), hosts, more, label('Occasion'), kind, custom, effect, label('Date'), when, countRow, error, save);
}
const setHosts = (date, ids) => apply((s) => rota.addSpecial(s, date, ids, { kind: 'set', label: '', counts: true }),
  () => `${names(ids)} ${ids.length > 1 ? 'have' : 'has'} ${short(date)}. The rest moved back${Object.entries(state.dates).some(([d, x]) => d > date && x.told) ? ', and confirmed dates stayed' : ' a week'}.`);
// Buttons that put one person on this week or next, from the People tab.
function putNow(p) {
  const buttons = [0, 1].filter((i) => !state.plan[i]?.hosts.includes(p.id)).map((i) => {
    const date = rota.slotDate(state, i);
    return el('button', `${cap(weekLabel(date))}, ${short(date)}`, { className: 'choice', onclick: () => {
      closeSheet();
      // Mandatory people usually host in pairs, so offer a partner first.
      if (rota.typeAt(p, date) === 'mandatory') openSet(date, p.id); else setHosts(date, [p.id]);
    } });
  });
  return buttons.length ? [el('p', 'Put on HH now', { className: 'label' }), ...buttons, el('p', 'Whoever was planned moves back a week.', { className: 'help' }), el('p', 'Details', { className: 'label' })] : [];
}
// Moves the people of a later week up to this week or next, from the HH tab.
function openMoveUp(w) {
  const open = [0, 1].filter((i) => !state.plan[i]?.off);
  const buttons = open.map((i) => {
    const date = rota.slotDate(state, i);
    return el('button', `${cap(weekLabel(date))}, ${short(date)}`, { className: 'choice', onclick: () => { closeSheet(); setHosts(date, w.hosts); } });
  });
  openDialog(`Put ${w.names.join(' & ')} on HH`,
    el('p', `Expected on ${short(w.date)}. If you move them up, whoever was planned moves back a week.`, { className: 'help' }),
    ...buttons, el('button', 'More options', { className: 'quiet center', onclick: () => { closeSheet(); openDay(w.date); } }));
}
// Puts someone on a date with no occasion. Whoever was planned moves back a week.
function openSet(date, first) {
  const now = rota.calendar(state, date).find((w) => w.date === date);
  const set = now.special?.kind === 'set';
  const pick = hostPickers(first ? [first] : set ? now.hosts : []);
  const error = el('p', null, { className: 'bad', hidden: true });
  error.setAttribute('role', 'alert');
  openDialog(`Set someone for ${short(date)}`,
    el('p', `${set || !now.names.length ? 'Everyone else' : now.names.join(' & ')} moves back a week. This counts as a turn for whoever you choose.`.replace(/( & .*) moves/, '$1 move'), { className: 'help' }),
    el('p', 'Who', { className: 'label' }), ...pick.nodes, error,
    el('button', 'Set', { className: 'main', onclick: () => {
      const ids = pick.ids();
      error.textContent = !ids.length ? 'Choose who does it.' : ids[0] === ids[1] ? 'Choose two different people.' : '';
      error.hidden = !error.textContent;
      if (!error.hidden) return;
      closeSheet();
      setHosts(date, ids);
    } }));
}
const endSpecial = (date) => apply((s) => rota.cancelSpecial(s, date), () => `${short(date)} is back to the normal order.`);
$('special').onclick = () => openSpecial();

// --- Invitation song ---
// Unsaved words are kept, in case the pop-up is closed or the phone leaves the app midway.
const SONG_DRAFT = 'happy-hour-song-draft';
const songDraft = {
  get(date) { try { const d = JSON.parse(localStorage.getItem(SONG_DRAFT)); return d?.date === date ? d.text : null; } catch { return null; } },
  set(date, text) { try { localStorage.setItem(SONG_DRAFT, JSON.stringify({ date, text })); } catch { /* only lost if closed before saving */ } },
  clear() { try { localStorage.removeItem(SONG_DRAFT); } catch { /* nothing stored */ } },
};
const songTitle = (date) => `Song for ${short(date)}`;
function openSong(date) {
  const { song } = state.dates[date];
  openDialog(songTitle(date),
    el('p', song, { className: 'song', dir: 'auto' }),
    el('button', 'Share song', { className: 'main', onclick: () => {
      closeSheet();
      shareOr({ text: song }, async () => { await navigator.clipboard.writeText(song); notify('Song copied. Paste it in your group chat.'); });
    } }),
    el('button', 'Edit', { onclick: () => editSong(date) }),
    el('button', 'Delete song', { className: 'remove', onclick: () => { closeSheet(); songDraft.clear(); apply((s) => rota.setSong(s, date, ''), () => `Song for ${short(date)} deleted.`); } }));
}
function editSong(date) {
  const saved = state.dates[date]?.song ?? '';
  const draft = songDraft.get(date);
  const text = el('textarea', null, { value: draft ?? saved, rows: 8, maxLength: 3000, placeholder: 'Write or paste the song here', dir: 'auto', autocomplete: 'off' });
  text.setAttribute('aria-label', 'Song');
  const error = el('p', null, { className: 'bad', hidden: true });
  error.setAttribute('role', 'alert');
  text.oninput = () => { error.hidden = true; songDraft.set(date, text.value); };
  const body = [text, error, el('button', 'Save song', { className: 'main', onclick: () => {
    if (!text.value.trim()) { error.textContent = saved ? 'The song is empty. To remove it, go back and tap Delete song.' : 'Write or paste the song first.'; error.hidden = false; return; }
    if (apply((s) => rota.setSong(s, date, text.value))) { songDraft.clear(); openSong(date); }
  } })];
  if (draft != null && draft !== saved) body.unshift(el('p', 'Your unsaved words are still here.', { className: 'help' }));
  openDialog(songTitle(date), ...body);
}

$('who').onchange = () => { who = +$('who').value; renderCalendar(); };
const step = (k) => { if (!$(k < 0 ? 'prev' : 'next').disabled) { month = addMonths(month, k); renderCalendar(); } };
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
let touch = null;
$('month').addEventListener('touchstart', (e) => { touch = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
$('month').addEventListener('touchend', (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.clientX;
  const dy = e.changedTouches[0].clientY - touch.clientY;
  touch = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
}, { passive: true });
$('lock').onclick = () => {
  const earlier = state.plan.length === 0 ? state.start : rota.slotDate(state, state.plan.length);
  const also = earlier.slice(0, 7) < month;
  apply((s) => rota.lock(s, monthEnd(month)), () => `${monthName(month)} is locked${also ? ', and the weeks before it' : ''}.`);
};
$('unlock').onclick = () => apply((s) => rota.unlock(s, `${month}-01`), () => 'Unlocked. These dates, and any after them, can change again.');

const monthList = () => rota.calendar(state, monthEnd(month)).filter((w) => w.date.startsWith(month));
$('share-month').onclick = () => openDialog(`Share ${monthName(month)}`,
  el('button', 'As an image', { className: 'main', onclick: () => { closeSheet(); shareImage(); } }),
  el('button', 'As text', { onclick: () => {
    closeSheet();
    const text = [`HH in ${monthName(month)}`, ...monthList().map((w) => `${short(w.date)}: ${title(w)}${w.special ? w.special.label && `, ${w.special.label}` : w.status === 'expected' ? ' (expected)' : ''}${w.note ? `, ${w.note}` : ''}`)].join('\n');
    shareOr({ text }, async () => { await navigator.clipboard.writeText(text); notify('Copied. Paste it in your group chat.'); });
  } }));
// Drawn without waiting, because iPhone only allows sharing right after a tap.
function shareImage() {
  const list = monthList();
  const W = 1080, ROW = 150, TOP = 260;
  const canvas = el('canvas', null, { width: W, height: TOP + list.length * ROW + 60 });
  const c = canvas.getContext('2d');
  const font = (px, weight = 400) => { c.font = `${weight} ${px}px -apple-system, system-ui, sans-serif`; };
  c.fillStyle = '#f1f4f2'; c.fillRect(0, 0, W, canvas.height);
  c.fillStyle = '#173a30'; c.fillRect(0, 0, W, 210);
  c.fillStyle = '#b4cbc1'; font(40); c.fillText('Happy Hour', 64, 84);
  c.fillStyle = '#fff'; font(72, 700); c.fillText(monthName(month), 64, 164);
  list.forEach((w, i) => {
    const y = TOP + i * ROW;
    c.fillStyle = '#5a6a63'; font(40); c.fillText(fmt(w.date, { weekday: 'short', day: 'numeric' }), 64, y + 70);
    c.fillStyle = w.names.length ? '#14211c' : '#5a6a63';
    let px = 52; do font(px, 700); while (c.measureText(title(w)).width > W - 330 && --px > 24);
    c.fillText(title(w), 270, y + 70);
    const sub = [w.special?.label ?? (w.status === 'expected' ? 'Expected' : ''), w.note].filter(Boolean).join(', ');
    c.fillStyle = '#5a6a63'; font(32); if (sub) c.fillText(sub, 270, y + 114, W - 330);
    if (i) { c.fillStyle = '#dfe6e2'; c.fillRect(64, y - 8, W - 128, 2); }
  });
  const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (x) => x.charCodeAt(0));
  const file = new File([bytes], `happy-hour-${month}.png`, { type: 'image/png' });
  shareOr({ files: [file] }, () => download(file));
}
function download(file) {
  const a = el('a', null, { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}

$('undo').onclick = () => { if (before) { state = before; before = null; save(); render(); notify('Undone.'); } };
const touchScreen = matchMedia('(pointer: coarse)');
function openAdd() {
  $('add-status').textContent = $('add-name').value = '';
  openSheet($('add-sheet'));
  // On a phone this would pull the keyboard up in the middle of the slide.
  if (!touchScreen.matches) $('add-name').focus();
}
$('open-add').onclick = openAdd;
$('go-people').onclick = () => { show('people'); openAdd(); };
// Sheets close with the x, Escape, a tap outside or a swipe down.
for (const sheet of document.querySelectorAll('dialog')) {
  const panel = sheet.querySelector('.panel');
  const scrim = sheet.querySelector('.scrim');
  let from = null;
  let last = null;
  sheet.addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(sheet); });
  sheet.addEventListener('submit', (e) => { if (e.target.method === 'dialog') { e.preventDefault(); closeSheet(sheet); } });
  scrim.addEventListener('click', () => closeSheet(sheet));
  const drag = (dy) => {
    panel.style.transition = scrim.style.transition = dy == null ? '' : 'none';
    panel.style.transform = dy == null ? '' : `translateY(${dy}px)`;
    scrim.style.opacity = dy == null ? '' : 1 - dy / panel.offsetHeight;
  };
  panel.addEventListener('touchstart', (e) => {
    const handle = e.target.closest('.grab, .sheet-head') || panel.scrollHeight <= panel.clientHeight;
    from = handle && !e.target.closest('input, select, textarea') ? { y: e.touches[0].clientY, moved: false } : null;
  }, { passive: true });
  panel.addEventListener('touchmove', (e) => {
    if (!from) return;
    const y = e.touches[0].clientY;
    const dy = y - from.y;
    if (!from.moved && Math.abs(dy) < 6) return;
    from.moved = true;
    last = { y, t: e.timeStamp, speed: last ? (y - last.y) / Math.max(1, e.timeStamp - last.t) : 0 };
    drag(Math.max(0, dy));
  }, { passive: true });
  const end = (e) => {
    if (from?.moved) {
      const dy = e.changedTouches[0].clientY - from.y;
      const flick = last?.speed > 0.5;
      drag(null);
      if (e.type === 'touchend' && dy > 0 && (dy > 90 || flick)) closeSheet(sheet);
    }
    from = last = null;
  };
  panel.addEventListener('touchend', end);
  panel.addEventListener('touchcancel', end);
}
// iPhone only shows the pressed look of buttons when the page listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });
function show(t) { if (rolling) return; tab = t; if (t === 'calendar') { month = state.start.slice(0, 7); who = 0; } notify(''); render(); document.querySelector('main').scrollTop = 0; }
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);

$('add').onsubmit = (e) => {
  e.preventDefault();
  const text = $('add-name').value;
  const type = document.querySelector('[name=add-type]:checked').value;
  if (apply((s) => rota.addPerson(s, text, type), () => `Added ${text.trim()}.`)) $('add-name').value = '';
  $('add-status').textContent = $('notice-text').textContent;
  $('add-name').focus();
};
$('shuffle').onclick = () => apply(rota.shuffle, () => 'Shuffled. Weeks already rolled stay the same.');
$('start').onchange = (e) => apply((s) => {
  if (!e.target.value || e.target.value < rota.todayISO()) throw new Error('Pick today or a later date.');
  return rota.reschedule(s, { start: e.target.value });
}, () => `Next HH is ${short(state.start)}. ${carried()}`.trim(), true);
$('every').onchange = (e) => apply((s) => rota.reschedule(s, { everyWeeks: +e.target.value }), () => `Schedule changed. ${carried()}`.trim(), true);
// After the schedule moved: remind that people who agreed to a date have a new one.
const carried = () => (Object.entries(state.dates).some(([d, x]) => d >= state.start && x.told) ? 'Confirmed HHs moved along, so tell those people the new dates.' : '');

async function shareOr(data, fallback) {
  try { if (navigator.share && (!data.files || navigator.canShare?.(data))) await navigator.share(data); else await fallback(); return true; }
  catch (err) { if (err.name !== 'AbortError') notify('Sharing didn’t work on this device.'); return false; }
}
$('share').onclick = () => {
  const text = state.plan.slice(0, rota.PLAN_AHEAD).map((w, i) => {
    const date = rota.slotDate(state, i);
    if (w.off) return `No HH ${weekLabel(date)} (${short(date)}).`;
    return `${names(w.hosts)} ${w.hosts.length > 1 ? 'are' : 'is'} doing HH ${weekLabel(date)} (${short(date)})${w.special?.label ? `: ${w.special.label}` : ''}.`;
  }).join('\n');
  shareOr({ text }, async () => { await navigator.clipboard.writeText(text); notify('Copied. Paste it in your group chat.'); });
};
$('backup').onclick = $('nudge-backup').onclick = async () => {
  const file = new File([JSON.stringify(state, null, 2)], `happy-hour-backup-${rota.todayISO()}.json`, { type: 'application/json' });
  const done = await shareOr({ files: [file] }, () => download(file));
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
  if (rolling || [...document.querySelectorAll('dialog[open]')].some((d) => !closing.has(d))) return;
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
if (unreadable) notify('Your saved list couldn’t be read. Restore a backup from More.', false, true);
// The real height of the app on the Home Screen. Something pinned to the screen edges has
// the right size until a keyboard has been open, after which iOS can report it too small.
const frame = { width: 0, height: 0, typed: false };
function measureFrame() {
  if (!matchMedia('(display-mode: standalone)').matches && !navigator.standalone) return;
  const probe = el('div');
  probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none';
  document.body.append(probe);
  const { width } = probe.getBoundingClientRect();
  let { height } = probe.getBoundingClientRect();
  probe.remove();
  // Never taller than the glass itself.
  const upright = innerWidth <= innerHeight;
  const glass = upright ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  if (glass) height = Math.min(height, glass);
  if (width === frame.width && frame.typed && height < frame.height) return;
  if (width !== frame.width) frame.typed = false;
  frame.width = width;
  frame.height = height;
  document.documentElement.style.setProperty('--app-height', `${height}px`);
}
measureFrame();
document.addEventListener('focusin', (e) => { if (e.target.matches('input:not([type=radio], [type=checkbox]), textarea')) frame.typed = true; });
for (const type of ['resize', 'pageshow', 'load']) window.addEventListener(type, measureFrame);
// iPhone moves the whole page up to show a field above the keyboard, and doesn't always
// move it back. Put it back once nothing is being typed.
const settleFrame = () => { if (!document.activeElement?.matches('input:not([type=radio], [type=checkbox]), select, textarea')) scrollTo(0, 0); };
document.addEventListener('focusout', () => { setTimeout(settleFrame, 50); setTimeout(settleFrame, 400); });
window.visualViewport?.addEventListener('resize', () => setTimeout(settleFrame, 50));
document.addEventListener('visibilitychange', () => { if (!document.hidden) { open(); measureFrames(); } });
setTimeout(measureFrames, 1200);
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
