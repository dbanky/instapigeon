// The page: a month calendar of every part that is planned or published, a dialog to change a post,
// one to add a post, the settings and the history. Everything goes through the same API scripts use.

const $ = (id) => document.getElementById(id);

// --- small helpers ---------------------------------------------------------------------------

// Builds an element. Text is always set as text, never as HTML, so nothing a caption contains can run.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'on') for (const [type, fn] of Object.entries(value)) node.addEventListener(type, fn);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

const ICONS = {
  carousel: '<rect x="2" y="4" width="9" height="9" rx="2"/><path d="M6 2.5h6.5a1.5 1.5 0 0 1 1.5 1.5v6.5"/>',
  reel: '<rect x="2" y="2" width="12" height="12" rx="3"/><path d="M6.7 5.6v4.8l4-2.4z" fill="currentColor"/>',
  story: '<circle cx="8" cy="8" r="6" stroke-dasharray="2.6 1.6"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/>',
  published: '<path d="M3 8.5l3.2 3.2L13 5"/>',
  update: '<path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/><path d="M3 13.5h10"/>',
  code: '<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"/>',
  external: '<path d="M6.5 3.5h-3v9h9v-3"/><path d="M9.5 3h3.5v3.5M13 3L7.5 8.5"/>',
  failed: '<path d="M8 3v6"/><circle cx="8" cy="12.3" r="0.6" fill="currentColor"/>',
  publishing: '<path d="M8 2.5a5.5 5.5 0 1 0 5.5 5.5"/>',
  down: '<path d="M3 6l5 5 5-5"/>',
  calendar: '<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 7h11M5.5 2v3M10.5 2v3"/>',
  place: '<path d="M8 14.2s4.5-4.2 4.5-7.7a4.5 4.5 0 0 0-9 0c0 3.5 4.5 7.7 4.5 7.7z"/><circle cx="8" cy="6.5" r="1.6"/>',
  log: '<path d="M3 4h10M3 8h10M3 12h6"/>',
  pointer: '<path d="M3.5 2.5l9.5 4.3-4 1.4-1.4 4z"/>',
  left: '<path d="M10 3L5 8l5 5"/>', right: '<path d="M6 3l5 5-5 5"/>', close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  settings: '<path d="M6.49 3.13L6.73 1.42L9.27 1.42L9.51 3.13L10.38 3.49L11.76 2.45L13.55 4.24L12.51 5.62L12.87 6.49L14.58 6.73L14.58 9.27L12.87 9.51L12.51 10.38L13.55 11.76L11.76 13.55L10.38 12.51L9.51 12.87L9.27 14.58L6.73 14.58L6.49 12.87L5.62 12.51L4.24 13.55L2.45 11.76L3.49 10.38L3.13 9.51L1.42 9.27L1.42 6.73L3.13 6.49L3.49 5.62L2.45 4.24L4.24 2.45L5.62 3.49z"/><circle cx="8" cy="8" r="2.1"/>',
  theme: '<path d="M13 9.2A5.5 5.5 0 0 1 6.8 3 5.5 5.5 0 1 0 13 9.2z"/>',
  signout: '<path d="M6 2.5H3.5v11H6M10 5l3 3-3 3M13 8H6.5"/>',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];   // fixed markup from this file only
  return svg;
}

async function api(method, path, body) {
  const options = { method, headers: {} };
  if (body instanceof Blob) { options.body = body; options.headers['Content-Type'] = 'application/octet-stream'; }
  else if (body !== undefined) { options.body = JSON.stringify(body); options.headers['Content-Type'] = 'application/json'; }
  const response = await fetch(path, options);
  if (response.status === 401) { location.href = '/signin.html'; throw new Error('Signed out.'); }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `The service answered ${response.status}.`);
  return data;
}

const KIND_NAME = { carousel: 'Carousel', reel: 'Reel', story: 'Story' };
const STATE_NAME = { scheduled: 'Planned', publishing: 'Publishing…', published: 'Published', failed: 'Failed', off: 'Switched off' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const pad = (n) => String(n).padStart(2, '0');
const stateOf = (part) => (part.status === 'published' ? 'published' : !part.enabled ? 'off' : part.status);
const kindLabel = (part) => (part.kind === 'carousel' && part.files === 1 ? 'Photo' : KIND_NAME[part.kind]);
// Dates are always written 2026-12-24 and times 18:00 (24 hours), whatever the browser's language.
// A moment from the server is shown in the service's time zone, like everything on the calendar.
const niceMoment = (iso) => new Date(iso).toLocaleString('sv-SE', { timeZone: status.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DATE_FIELD = { type: 'text', class: 'date-input', inputMode: 'numeric', placeholder: 'YYYY-MM-DD', pattern: '\\d{4}-\\d{2}-\\d{2}', maxLength: 14, title: 'Year-month-day, like 2026-12-24', autocomplete: 'off' };
const TIME_FIELD = { type: 'text', class: 'time-input', inputMode: 'numeric', placeholder: 'HH:MM', pattern: '([01]\\d|2[0-3]):[0-5]\\d', maxLength: 5, title: '24-hour time, like 18:00', autocomplete: 'off' };

// A time typed the short way becomes HH:MM: 2000 -> 20:00, 930 -> 09:30, 8 -> 08:00, 8.30 -> 08:30.
// Anything that is not a time of day is left as typed, for the field to complain about.
function tidyTime(typed) {
  const text = typed.trim();
  const m = /^(\d{1,2})$/.exec(text) ?? /^(\d{1,2})(\d{2})$/.exec(text) ?? /^(\d{1,2})\s*[:.,;h -]\s*(\d{2})$/i.exec(text);
  if (!m) return typed;
  const hours = Number(m[1]), minutes = Number(m[2] ?? 0);
  return hours > 23 || minutes > 59 ? typed : `${pad(hours)}:${pad(minutes)}`;
}
// A date typed the short way becomes YYYY-MM-DD: 20270115, 270115, 2027.1.15, 2027/01/15 and
// 15.1.2027 -> 2027-01-15. Without a year (0115, 1.15, 1-15) it is the next such day from today on.
// Anything that is not a day of the calendar is left as typed, for the field to complain about.
function tidyDate(typed, today) {
  const text = typed.trim().replace(/\.$/, '');
  const SEP = '\\s*[-./ ]\\s*';
  const tryOn = (pattern) => new RegExp(`^${pattern}$`).exec(text);
  let year, month, day, m;
  if ((m = tryOn('(\\d{4})(\\d{2})(\\d{2})') ?? tryOn(`(\\d{4})${SEP}(\\d{1,2})${SEP}(\\d{1,2})`))) [, year, month, day] = m;
  else if ((m = tryOn('(\\d{2})(\\d{2})(\\d{2})'))) [year, month, day] = [`20${m[1]}`, m[2], m[3]];
  else if ((m = tryOn('(\\d{1,2})\\s*\\.\\s*(\\d{1,2})\\s*\\.\\s*(\\d{4})'))) [, day, month, year] = m;   // day first only with dots
  else if ((m = tryOn('(\\d{2})(\\d{2})') ?? tryOn(`(\\d{1,2})${SEP}(\\d{1,2})`))) [, month, day] = m;
  else return typed;
  const real = (y) => {
    const date = new Date(Date.UTC(y, month - 1, day));
    return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(day) ? `${y}-${pad(month)}-${pad(day)}` : null;
  };
  if (year) return real(year) ?? typed;
  const thisYear = Number(today.slice(0, 4));
  const soon = real(thisYear);
  return (soon && soon >= today ? soon : real(thisYear + 1) ?? soon) ?? typed;
}
const todayIs = () => status?.now.slice(0, 10) ?? new Date().toLocaleDateString('sv-SE');

// Every time and date field on the page, also those made later. Runs before the forms see the change.
document.addEventListener('change', (event) => {
  const field = event.target;
  if (field.classList?.contains('time-input')) field.value = tidyTime(field.value);
  if (field.classList?.contains('date-input')) field.value = tidyDate(field.value, todayIs());
}, true);

// --- choosing a day on a small calendar ------------------------------------------------------

// One calendar for every date field. It opens under the field from the button beside it, and goes
// away as soon as it has done its work or is no longer wanted: when a day is chosen, on Escape, on a
// click or a tap anywhere else, when the focus leaves the field and the calendar, when the dialog
// scrolls or the window changes size. It is the page's own, not the browser's date picker, so it
// looks and closes the same way everywhere.
const datePop = (() => {
  const title = el('strong', { class: 'date-pop-title', 'aria-live': 'polite' });
  const previous = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Previous month' }, icon('left'));
  const next = el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Next month' }, icon('right'));
  const grid = el('div', { class: 'date-pop-days' });
  const today = el('button', { type: 'button', class: 'linklike small' }, 'Today');
  const pop = el('div', { class: 'date-pop', role: 'dialog', 'aria-label': 'Choose a day', hidden: true },
    el('div', { class: 'date-pop-head' }, previous, title, next),
    el('div', { class: 'date-pop-week', 'aria-hidden': 'true' }, WEEKDAYS.map((d) => el('span', {}, d.slice(0, 2)))),
    grid,
    el('div', { class: 'date-pop-foot' }, today));
  let field = null, button = null;   // the date field the calendar is open for, and its button
  let view = null;                    // { year, month } on show, month 0-11
  let escapedAt = 0;                  // when Escape last closed the calendar
  const key = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text);

  function draw(focusKey) {
    const first = new Date(view.year, view.month, 1);
    const lead = (first.getDay() + 6) % 7;   // Monday first, like the big calendar
    const now = todayIs();
    const chosen = isDay(field.value) ? field.value : null;
    title.textContent = `${MONTHS[view.month]} ${view.year}`;
    // No way back into months that are over: a post cannot be planned in the past.
    previous.disabled = key(new Date(view.year, view.month, 0)) < now;
    grid.replaceChildren(...Array.from({ length: 42 }, (_, i) => {
      const date = new Date(view.year, view.month, 1 - lead + i);
      const k = key(date);
      const classes = ['date-pop-day', date.getMonth() !== view.month && 'other', k === now && 'today', k === chosen && 'chosen'].filter(Boolean).join(' ');
      return el('button', { type: 'button', class: classes, disabled: k < now, tabIndex: -1, 'data-day': k,
        'aria-label': `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}${k === now ? ', today' : ''}`, 'aria-pressed': k === chosen ? 'true' : null }, String(date.getDate()));
    }));
    // One day takes part in the Tab order; the arrow keys move between the days.
    const target = grid.querySelector(`[data-day="${focusKey}"]:not(:disabled)`) ?? grid.querySelector('.chosen:not(:disabled)')
      ?? grid.querySelector('.today') ?? grid.querySelector('.date-pop-day:not(.other):not(:disabled)') ?? grid.querySelector('.date-pop-day:not(:disabled)');
    if (target) target.tabIndex = 0;
    return target;
  }

  // Under the field; above it when there is no room below; never off the edge of the window.
  function place() {
    const box = field.closest('.date-field').getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = pop;
    const below = box.bottom + 6;
    const top = below + height <= innerHeight - 8 ? below : Math.max(8, box.top - 6 - height);
    pop.style.top = `${top}px`;
    pop.style.left = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
  }

  function open(forField, fromButton) {
    if (field) close();
    field = forField; button = fromButton;
    const start = isDay(field.value) && field.value >= todayIs() ? field.value : todayIs();
    view = { year: Number(start.slice(0, 4)), month: Number(start.slice(5, 7)) - 1 };
    (field.closest('dialog') ?? document.body).append(pop);   // inside the open dialog, or it would lie under it
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const target = draw(start);
    place();
    target?.focus({ preventScroll: true });
  }

  function close({ refocus = false } = {}) {
    if (!field) return;
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    const back = field;
    field = null; button = null;
    if (refocus) back.focus({ preventScroll: true });
  }

  function choose(day) {
    const target = field;
    close({ refocus: true });
    if (target.value === day) return;
    target.value = day;
    for (const type of ['input', 'change']) target.dispatchEvent(new Event(type, { bubbles: true }));
  }

  function turn(by, focusKey) {
    const date = new Date(view.year, view.month + by, 1);
    view = { year: date.getFullYear(), month: date.getMonth() };
    return draw(focusKey);
  }

  previous.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  today.addEventListener('click', () => choose(todayIs()));
  grid.addEventListener('click', (event) => {
    const day = event.target.closest('.date-pop-day');
    if (day && !day.disabled) choose(day.dataset.day);
  });
  // Arrow keys walk the days, also into the next month; Page Up and Page Down turn the month.
  grid.addEventListener('keydown', (event) => {
    const from = event.target.dataset?.day;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    const months = { PageUp: -1, PageDown: 1 }[event.key];
    if (!from || (step === undefined && months === undefined)) return;
    event.preventDefault();
    const [y, m, d] = from.split('-').map(Number);
    const to = months === undefined ? new Date(y, m - 1, d + step) : new Date(y, m - 1 + months, Math.min(d, new Date(y, m + months, 0).getDate()));
    if (key(to) < todayIs()) return;
    const inView = to.getFullYear() === view.year && to.getMonth() === view.month;
    if (!inView) view = { year: to.getFullYear(), month: to.getMonth() };
    draw(key(to))?.focus({ preventScroll: true });
  });
  // Stops being wanted: Escape, a click elsewhere, the focus going elsewhere, scrolling, resizing.
  const inside = (node) => pop.contains(node) || Boolean(field?.closest('.date-field').contains(node));
  document.addEventListener('keydown', (event) => {
    if (!field || event.key !== 'Escape') return;
    event.preventDefault();      // only the calendar closes, not the dialog behind it
    event.stopPropagation();
    escapedAt = Date.now();
    close({ refocus: true });
  }, true);
  document.addEventListener('pointerdown', (event) => { if (field && !inside(event.target)) close(); }, true);
  document.addEventListener('focusin', (event) => { if (field && !inside(event.target)) close(); });
  document.addEventListener('scroll', (event) => { if (field && !pop.contains(event.target)) close(); }, true);
  addEventListener('resize', () => close());
  // Typing a date by hand is the other way to give one: the calendar steps aside.
  document.addEventListener('input', (event) => { if (field && event.target === field) close(); });
  // A dialog that closes (Save, the cross) takes its calendar with it; Escape was the calendar's.
  document.addEventListener('close', () => close(), true);
  document.addEventListener('cancel', (event) => {
    if (field || Date.now() - escapedAt < 400) { event.preventDefault(); close({ refocus: true }); }
  }, true);

  return {
    get isOpen() { return field !== null; },
    toggle: (forField, fromButton) => (field === forField ? close({ refocus: true }) : open(forField, fromButton)),
  };
})();

// Puts a calendar button beside a date field. The day chosen on the calendar is written into the
// field as YYYY-MM-DD, as if it had been typed.
function withPicker(field) {
  const button = el('button', { type: 'button', class: 'icon-button date-button', title: 'Choose the day on a calendar', 'aria-label': 'Choose the day on a calendar', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, icon('calendar'));
  button.addEventListener('click', () => datePop.toggle(field, button));
  const wrap = el('span', { class: 'date-field' });
  field.replaceWith(wrap);
  wrap.append(field, button);
  return wrap;
}
withPicker($('newDate'));

// --- state -----------------------------------------------------------------------------------

let posts = [];
let status = null;
let shown = null;        // { year, month } of the calendar, month 0-11
let openId = null;       // the post in the dialog
let postEdited = false;  // something in that dialog was changed and not saved yet

async function refresh({ fresh = false } = {}) {
  const [postData, statusData] = await Promise.all([api('GET', '/api/posts'), api('GET', `/api/status${fresh ? '?fresh=1' : ''}`)]);
  posts = postData.posts;
  status = statusData;
  if (!shown) shown = { year: Number(status.now.slice(0, 4)), month: Number(status.now.slice(5, 7)) - 1 };
  renderHeader();
  renderFooter();
  renderSetup();
  renderCalendar();
  renderAttention();
  renderHistory();
  // The open dialog follows the service (a part turns "published"), but never while it holds changes
  // that are not saved yet: those would be lost.
  if (openId && $('postDialog').open && !postEdited && !datePop.isOpen) {
    const post = posts.find((p) => p.id === openId);
    if (post) fillPost(post);
  }
}

// --- header ----------------------------------------------------------------------------------

function setPill(node, kind, text, title) {
  node.className = `pill ${kind}`;
  node.replaceChildren(el('span', { class: 'dot' }), text);
  node.title = title ?? '';
  node.hidden = false;
}

function renderHeader() {
  const { account, publicFolder } = status;
  if (account?.ok) {
    const quota = account.quota ? ` · ${account.quota.used} of ${account.quota.limit ?? '?'} posts used in 24 h` : '';
    setPill($('accountPill'), 'ok', `@${account.username}`, `Connected to Instagram${quota}`);
  } else {
    setPill($('accountPill'), status.setup.instagram ? 'bad' : 'unsure', status.setup.instagram ? 'Instagram not connected' : 'Instagram not set up', account?.detail);
  }
  const kind = publicFolder.ok === true ? 'ok' : publicFolder.ok === false && status.setup.publicFolder ? 'bad' : 'unsure';
  setPill($('folderPill'), kind, !status.setup.publicFolder ? 'Public folder not set up' : publicFolder.ok === false ? 'Public folder problem' : 'Public folder', publicFolder.detail);
}

// --- footer ----------------------------------------------------------------------------------

// The project, the version that is running, and whether a newer one is out.
function renderFooter() {
  const update = status.update;
  const project = update?.project ?? 'https://github.com/dbanky/instapigeon';
  const link = (href, ...children) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...children);
  let state;
  if (!update || !update.enabled) state = el('span', {}, 'Update check off');
  else if (update.newer) state = el('a', { class: 'foot-update', href: update.newer.url, target: '_blank', rel: 'noopener noreferrer' }, icon('update'), `${update.newer.version} is available`);
  else if (update.checked) state = el('span', { class: 'foot-ok' }, icon('published'), 'Latest version');
  else if (update.error) state = el('span', { title: update.error }, 'Could not check for updates');
  else state = el('span', {}, 'Checking for updates…');
  $('footer').replaceChildren(
    el('span', {}, 'Instapigeon ', el('strong', {}, status.version)),
    state,
    link(project, icon('code'), 'GitHub'),
    link(`${project}/issues`, 'Report a problem'));
}

// --- calendar --------------------------------------------------------------------------------

function partsByDay() {
  const map = new Map();
  for (const post of posts) {
    for (const part of post.parts) {
      const day = part.when.slice(0, 10);
      if (!map.has(day)) map.set(day, []);
      map.get(day).push({ post, part });
    }
  }
  for (const list of map.values()) list.sort((a, b) => a.part.when.localeCompare(b.part.when));
  return map;
}

// When a post was last changed, and how: `modifiedVia` is "api" (a script) or "web" (this page).
// A post from before 0.7.0 that nobody changed since has neither, and nothing is said about it.
const VIA_NAME = { api: 'through the API', web: 'on this page' };
const VIA_ICON = { api: 'code', web: 'pointer' };
const lastChange = (post) => (post.modifiedAt ? `Last changed ${niceMoment(post.modifiedAt)}${VIA_NAME[post.modifiedVia] ? ` ${VIA_NAME[post.modifiedVia]}` : ''}` : '');
// How long ago that was, in words, for as long as it says more than the date does.
function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  const some = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return some(Math.round(minutes / 60), 'hour');
  const days = Math.round(minutes / (24 * 60));
  return days <= 30 ? some(days, 'day') : '';
}

function chip({ post, part }) {
  const state = stateOf(part);
  const changed = lastChange(post);
  // In the list on a phone, where a chip is wide, a small sign says how the post was last changed;
  // on the big calendar the chip's title says it in words.
  const via = VIA_ICON[post.modifiedVia] ? el('span', { class: 'via', 'aria-hidden': 'true' }, icon(VIA_ICON[post.modifiedVia])) : null;
  // The icon always says what it is; a second mark at the end says what happened to it.
  const mark = state === 'published' || state === 'failed' || state === 'publishing' ? el('span', { class: 'mark' }, icon(state)) : null;
  return el('button', {
    type: 'button', class: `chip ${state}`, title: `${kindLabel(part)} · ${STATE_NAME[state]} · ${post.title}${changed ? `\n${changed}` : ''}`,
    'aria-label': `${part.when.slice(11)} ${kindLabel(part)}, ${STATE_NAME[state]}: ${post.title}`,
    on: { click: () => openPost(post.id) },
  }, icon(part.kind), el('span', { class: 'time' }, part.when.slice(11)), el('span', { class: 'title' }, post.title), via, mark);
}

function renderCalendar() {
  const { year, month } = shown;
  $('monthTitle').textContent = `${MONTHS[month]} ${year}`;
  const byDay = partsByDay();
  const today = status.now.slice(0, 10);
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;                       // Monday first
  const count = new Date(year, month + 1, 0).getDate();
  const cells = Math.ceil((lead + count) / 7) * 7;
  const days = [];
  let any = false;
  for (let i = 0; i < cells; i++) {
    const date = new Date(year, month, 1 - lead + i);
    const key = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const inMonth = date.getMonth() === month;
    const items = byDay.get(key) ?? [];
    if (inMonth && items.length) any = true;
    days.push(el('div', { class: `day${inMonth ? '' : ' other'}${key === today ? ' today' : ''}${items.length || key === today ? '' : ' blank'}` },
      el('div', { class: 'day-head' }, el('span', { class: 'day-number' }, String(date.getDate())), el('span', { class: 'day-name' }, WEEKDAYS[(date.getDay() + 6) % 7])),
      el('div', { class: 'day-items' }, items.map(chip))));
  }
  $('days').replaceChildren(...days);
  $('emptyMonth').hidden = any;
}

function renderLegend() {
  const item = (name, text) => el('span', {}, icon(name), text);
  $('legend').replaceChildren(item('carousel', 'Carousel'), item('reel', 'Reel'), item('story', 'Story'),
    item('published', 'Published'), item('failed', 'Failed'), el('span', {}, 'Crossed out: switched off'),
    // the signs that only the list on a phone shows
    el('span', { class: 'legend-via' }, icon(VIA_ICON.api), 'Last changed through the API'), el('span', { class: 'legend-via' }, icon(VIA_ICON.web), 'Last changed on this page'));
}

function renderAttention() {
  const rows = [];
  for (const post of posts) {
    for (const part of post.parts) {
      if (part.enabled && part.status === 'failed') {
        rows.push(el('li', {}, el('button', { type: 'button', class: 'linklike', on: { click: () => openPost(post.id) } }, `${post.title} · ${kindLabel(part)}`), ` — ${part.error ?? 'failed'}`));
      }
    }
  }
  $('attentionList').replaceChildren(...rows);
  $('attention').hidden = !rows.length;
}

function renderHistory() {
  const rows = [];
  for (const post of posts) for (const part of post.parts) if (part.status === 'published') rows.push({ post, part });
  rows.sort((a, b) => (b.part.publishedAt ?? '').localeCompare(a.part.publishedAt ?? ''));
  $('historyCount').textContent = rows.length ? `· ${rows.length}` : '';
  $('historyNote').textContent = rows.length
    ? 'Published posts keep their text and link here. Their pictures and videos are deleted from the service.'
    : 'Nothing has been published yet. Every carousel, Reel and Story appears here once it is on Instagram.';
  // One line each: what it was (icon), which post (opens its text), when, and the way to Instagram.
  $('historyRows').replaceChildren(...rows.map(({ post, part }) => el('li', {},
    el('span', { class: 'kind', role: 'img', title: kindLabel(part), 'aria-label': kindLabel(part) }, icon(part.kind)),
    el('button', { type: 'button', class: 'history-title', title: 'Show the text of this post', on: { click: () => openPost(post.id) } }, post.title),
    el('time', { datetime: part.publishedAt }, niceMoment(part.publishedAt)),
    part.link
      ? el('a', { class: 'history-link', href: part.link, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Open the ${kindLabel(part)} of “${post.title}” on Instagram` }, 'Open', icon('external'))
      : el('span', { class: 'history-link muted' }, 'no link'))));
}

// --- the post dialog -------------------------------------------------------------------------

// The place a post is tagged with. It is set through the API only (see docs/api.md); the page shows
// it, so that what goes out with the photo, the carousel and the Reel can be seen before it does.
function showLocation(post) {
  const place = post.location;
  $('postLocation').hidden = !place;
  if (!place) return;
  $('postLocation').replaceChildren(el('span', { class: 'location-label' }, 'Location'),
    el('div', { class: 'location-current' }, icon('place'),
      el('span', { class: 'location-name' }, place.name || 'Location'), el('span', { class: 'muted small' }, `id ${place.id}`)),
    el('p', { class: 'muted small' }, post.state === 'done'
      ? 'The parts that carry it say so below. Instagram takes no location on a Story.'
      : 'Goes on the photo, the carousel and the Reel. Instagram takes no location on a Story that is posted for you.'));
}

// Under the heading of the dialog: when the post was last changed, and whether a script did it
// through the API or somebody on this page.
function showModified(post) {
  const line = $('postModified');
  line.hidden = !post.modifiedAt;
  if (!post.modifiedAt) return;
  const via = VIA_NAME[post.modifiedVia];
  const since = ago(post.modifiedAt);
  line.replaceChildren(el('span', {}, 'Last changed ', el('time', { datetime: post.modifiedAt }, niceMoment(post.modifiedAt))),
    since ? el('span', {}, since) : null,
    via ? el('span', { class: `via ${post.modifiedVia}` }, icon(VIA_ICON[post.modifiedVia]), via) : null);
}

// --- the videos of a post: which one is the Reel, which one the Story --------------------------

const ROLE_NAME = { reel: 'Reel', story: 'Story' };
const STORY_MAX_SECONDS = 60;   // Instagram takes no longer Story
const IS_VIDEO = /\.(mp4|mov)$/i;
const lengthOf = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${pad(Math.round(seconds) % 60)}`;
const sizeOf = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`);
const safeName = (name) => name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[^A-Za-z0-9]+/, '');
const badge = (role) => el('span', { class: `badge ${role}` }, icon(role), ROLE_NAME[role]);
const tooLong = () => `Too long for a Story: Instagram takes ${STORY_MAX_SECONDS} seconds at most.`;

// One video: its first frame (it plays, too), what it is posted as, its name, length and size.
// `uses` is what it is posted as: ['reel'], ['story'], both, or nothing. `describe(seconds)` gives
// the sentence under the name, { text, warn }; `controls` are the buttons and the role field.
function clipCard({ src, name, seconds, size, uses, describe, controls = [], onLength }) {
  const meta = el('span', { class: 'clip-meta muted small' });
  const says = el('p', { class: 'clip-says small' });
  const badges = el('div', { class: 'badges' }, uses.length ? uses.map(badge) : el('span', { class: 'badge' }, 'Not posted'));
  const fill = (length) => {
    meta.textContent = [length ? lengthOf(length) : null, sizeOf(size)].filter(Boolean).join(' · ');
    const { text, warn, noStory } = describe(length ?? 0);
    says.textContent = text;
    says.classList.toggle('warn', Boolean(warn));
    // A video that would be the Story but is too long for one: the word stays, crossed out.
    for (const mark of badges.querySelectorAll('.badge.story')) {
      mark.classList.toggle('off', Boolean(noStory));
      mark.title = noStory ? 'Not posted as a Story: the video is too long' : '';
    }
  };
  const label = `${uses.length ? `${uses.map((role) => ROLE_NAME[role]).join(' and ')} video` : 'Video that is not posted'}: ${name}`;
  // "#t=0.1" makes every browser show the first frame without loading the whole video.
  const video = el('video', { src: `${src}#t=0.1`, controls: true, preload: 'metadata', muted: true, playsInline: true, 'aria-label': label });
  if (!seconds) {
    video.addEventListener('loadedmetadata', () => {
      if (!Number.isFinite(video.duration)) return;
      fill(video.duration);
      onLength?.(video.duration);
    });
  }
  fill(seconds);
  return el('div', { class: `clip ${uses.join(' ')}`, role: 'group', 'aria-label': label, 'data-role': uses[0] ?? 'none' },
    el('div', { class: 'clip-frame' }, video),
    el('div', { class: 'clip-body' },
      badges, el('strong', { class: 'clip-name', title: name }, name), meta, says,
      controls.length ? el('div', { class: 'clip-actions' }, controls) : null));
}

// The field that says what a video is. With two videos they are the Reel and the Story; one video
// alone is both, or the Story only.
function roleField(role, pair, onChange) {
  const select = el('select', { 'aria-label': 'Post this video as', title: pair ? 'The other video takes the other role' : '' },
    el('option', { value: 'reel' }, pair ? 'Reel' : 'Reel and Story'),
    el('option', { value: 'story' }, pair ? 'Story' : 'Story only'));
  select.value = role;
  select.addEventListener('change', () => onChange(select.value));
  return el('label', { class: 'clip-role' }, el('span', {}, 'Post as'), select);
}

// A file operation in the post dialog. What was typed in the dialog is saved first, so that nothing
// is lost when the dialog shows the post again; then the focus goes back to where the work was.
async function changeFiles(doing, work, focusRole) {
  const box = $('postVideos');
  try {
    await savePost();
    setMessage('postMessage', doing);
    box.classList.add('busy');
    for (const control of box.querySelectorAll('button, select')) control.disabled = true;
    await work();
    delete box.dataset.shown;
    await refresh();
    (box.querySelector(`[data-role="${focusRole}"] :is(select, button)`) ?? box.querySelector('select, button'))?.focus();
  } catch (error) {
    delete box.dataset.shown;
    const post = posts.find((p) => p.id === openId);
    if (post) showVideos(post);
    setMessage('postMessage', error.message, true);
  } finally { box.classList.remove('busy'); }
}

// Opens the file chooser for a video that becomes the Reel video or the Story video of the post.
function pickVideo(post, role) {
  const input = $('videoPick');
  input.value = '';
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    let name = safeName(file.name);
    if (!IS_VIDEO.test(name)) return setMessage('postMessage', 'Choose an MP4 or MOV video.', true);
    // Never onto the file of the other video, whatever the new one is called.
    const holder = post.files.find((f) => f.type === 'video' && f.role === role);
    if (post.files.some((f) => f.name === name && f !== holder)) name = `${role}-${name}`;
    changeFiles(`Uploading ${file.name}… a long video takes a while.`,
      () => api('PUT', `/api/posts/${post.id}/files/${encodeURIComponent(name)}?role=${role}&replace=1`, file), role);
  };
  input.click();
}

function showVideos(post) {
  const box = $('postVideos');
  const all = post.files.filter((f) => f.type === 'video');
  const locked = post.state === 'done' || post.parts.some((p) => p.status === 'published' || p.status === 'publishing');
  // Drawn again only when something changed, so that a video that is playing is left alone.
  const signature = JSON.stringify([post.id, locked, all]);
  if (box.dataset.shown === signature) return;
  box.dataset.shown = signature;
  const reel = all.find((f) => f.role === 'reel');
  const story = all.find((f) => f.role === 'story');
  const address = (file) => `/api/posts/${post.id}/files/${encodeURIComponent(file.name)}`;

  const card = (file, uses) => {
    const role = uses.includes('reel') ? 'reel' : 'story';
    const describe = (seconds) => {
      const long = seconds > STORY_MAX_SECONDS;
      if (!uses.length) return { text: 'This post already has a video for the Reel. This one is not posted.' };
      if (uses.length === 2) {
        return long ? { text: `Posted as the Reel only. ${tooLong()} Add a shorter Story video.`, warn: true, noStory: true }
          : { text: 'This one video is posted as the Reel and as the Story.' };
      }
      if (role === 'reel') return { text: 'Posted as the Reel.' };
      if (long) return { text: `${tooLong()} Replace it with a shorter one.`, warn: true, noStory: true };
      return { text: reel ? 'Posted as the Story.' : 'Posted as the Story only. This post has no Reel.' };
    };
    const what = uses.length ? `the ${ROLE_NAME[role]} video` : file.name;
    const controls = locked ? [] : [
      uses.length ? roleField(role, Boolean(reel && story), (next) => changeFiles('Changing…',
        () => api('PATCH', `${address(file)}`, { role: next }), reel && story ? role : next)) : null,
      uses.length ? el('button', { type: 'button', class: 'action', 'aria-label': `Replace ${what} with another file`, on: { click: () => pickVideo(post, role) } }, 'Replace…') : null,
      el('button', { type: 'button', class: 'action danger', 'aria-label': `Remove ${what} from this post`, on: { click: () => {
        if (!confirm(`Remove ${file.name} from "${post.title}"? The file is deleted from the service.`)) return;
        changeFiles('Removing…', () => api('DELETE', address(file)), role);
      } } }, 'Remove'),
    ];
    // The length and the size in the address: a file that was replaced under the same name is fetched again.
    return clipCard({ src: `${address(file)}?v=${file.size}-${file.seconds ?? 0}`, name: file.name, seconds: file.seconds, size: file.size, uses, describe, controls });
  };
  // The place of a video that is not there, with the way to add it.
  const empty = (role, text) => el('div', { class: 'clip vacant', role: 'group', 'aria-label': `No ${ROLE_NAME[role]} video`, 'data-role': role },
    el('div', { class: 'clip-body' },
      el('div', { class: 'badges' }, badge(role)),
      el('strong', {}, role === 'story' && reel ? 'No Story video of its own' : `No ${ROLE_NAME[role]} video`),
      el('p', { class: 'small muted' }, text),
      el('div', { class: 'clip-actions' }, el('button', { type: 'button', class: 'action', on: { click: () => pickVideo(post, role) } }, `Add a ${ROLE_NAME[role]} video…`))));

  const cards = [];
  if (reel) cards.push(card(reel, story ? ['reel'] : ['reel', 'story']));
  else if (!locked) cards.push(empty('reel', story ? 'No Reel is posted. A Story video is never posted as a Reel.' : 'Add the video that is posted as the Reel.'));
  if (story) cards.push(card(story, ['story']));
  else if (!locked) cards.push(empty('story', reel ? 'The Story shows the Reel video. Add a shorter cut, 60 seconds at most, to give the Story its own video.' : 'Add a video of 60 seconds at most that is posted as the Story.'));
  for (const file of all) if (file !== reel && file !== story) cards.push(card(file, []));
  box.replaceChildren(...cards);
  box.hidden = !cards.length;
}

function partRow(post, part) {
  const state = stateOf(part);
  const locked = part.status === 'published' || part.status === 'publishing';
  const clip = part.video ? post.files.find((f) => f.name === part.video) : null;
  const length = clip?.seconds ? `, ${lengthOf(clip.seconds)}` : '';
  const count = part.kind === 'carousel' ? `${part.files} picture${part.files === 1 ? '' : 's'}`
    : part.kind === 'reel' ? `video${length}`
      : part.note && !part.enabled ? part.note
        : `${clip ? `${clip.role === 'story' ? 'its own video' : 'the Reel video'}${length} · ` : ''}visible for 24 hours`;
  const toggle = el('label', { class: 'switch', title: 'Post this part' },
    el('input', { type: 'checkbox', checked: part.enabled, disabled: locked, 'data-kind': part.kind, 'data-field': 'enabled', 'aria-label': `Post the ${kindLabel(part)}` }), el('span'));
  const when = locked
    ? el('span', { class: 'when small muted' }, part.publishedAt ? niceMoment(part.publishedAt) : '')
    : el('span', { class: 'when row' },
      withPicker(el('input', { ...DATE_FIELD, value: part.when.slice(0, 10), 'data-kind': part.kind, 'data-field': 'date', 'aria-label': `${kindLabel(part)} date`, required: true })),
      el('input', { ...TIME_FIELD, value: part.when.slice(11), 'data-kind': part.kind, 'data-field': 'time', 'aria-label': `${kindLabel(part)} time`, required: true }));
  const action = part.status === 'published'
    ? (part.link ? el('a', { class: 'action do', href: part.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open') : el('span'))
    : el('button', { type: 'button', class: 'action do', disabled: part.status === 'publishing', on: { click: () => postNow(post, part) } }, 'Post now');
  return el('div', { class: 'part' }, toggle,
    el('div', { class: 'what' }, el('strong', {}, icon(part.kind), kindLabel(part)), el('span', { class: 'small muted' }, count),
      part.location ? el('span', { class: 'small muted' }, `at ${part.location.name || `location ${part.location.id}`}`) : null,
      el('span', { class: `state ${state}` }, STATE_NAME[state])),
    when, action,
    part.error && part.status === 'failed' ? el('p', { class: 'error-text' }, part.error) : null,
    part.warning ? el('p', { class: 'error-text' }, part.warning) : null);
}

function fillPost(post) {
  postEdited = false;
  const done = post.state === 'done';
  $('postTitle').value = post.title;
  $('postCaption').value = post.caption;
  $('postCaption').readOnly = post.parts.some((p) => p.status === 'published' || p.status === 'publishing');
  const pictures = post.files.filter((file) => file.type === 'image');
  $('postMedia').replaceChildren(...pictures.map((file) => el('img', { src: `/api/posts/${post.id}/files/${encodeURIComponent(file.name)}`, alt: file.alt || file.name, loading: 'lazy' })));
  $('postMedia').hidden = !pictures.length;
  showVideos(post);
  showLocation(post);
  showModified(post);
  $('postParts').replaceChildren(...post.parts.map((part) => partRow(post, part)));
  $('postSave').hidden = done;
  setMessage('postMessage', done ? 'Published. The pictures and video are no longer stored.' : '');
}

function openPost(id) {
  const post = posts.find((p) => p.id === id);
  if (!post) return;
  openId = id;
  fillPost(post);
  if (!$('postDialog').open) $('postDialog').showModal();
}

function setMessage(id, text, bad = false) {
  $(id).textContent = text;
  $(id).className = `message${bad ? ' bad' : ''}`;
}

// The fields of a video do their work at once: they are not something that waits for Save.
for (const type of ['input', 'change']) $('postForm').addEventListener(type, (event) => { if (!event.target.closest('#postVideos')) postEdited = true; });

async function savePost() {
  const post = posts.find((p) => p.id === openId);
  const changes = {};
  if ($('postTitle').value !== post.title) changes.title = $('postTitle').value;
  if (!$('postCaption').readOnly && $('postCaption').value !== post.caption) changes.caption = $('postCaption').value;
  for (const part of post.parts) {
    if (part.status === 'published' || part.status === 'publishing') continue;
    const field = (name) => $('postParts').querySelector(`[data-kind="${part.kind}"][data-field="${name}"]`);
    const change = {};
    if (field('enabled').checked !== part.enabled) change.enabled = field('enabled').checked;
    const when = `${field('date').value}T${field('time').value}`;
    if (when !== part.when) change.when = when;
    if (Object.keys(change).length) changes[part.kind] = change;
  }
  if (Object.keys(changes).length) await api('PATCH', `/api/posts/${post.id}`, changes);
  postEdited = false;
}

async function postNow(post, part) {
  if (!confirm(`Publish the ${kindLabel(part).toLowerCase()} of "${post.title}" to Instagram now?`)) return;
  try {
    await savePost();
    await api('POST', `/api/posts/${post.id}/${part.kind}/publish`);
    setMessage('postMessage', 'Publishing… this can take a minute or two for a video.');
    await refresh();
  } catch (error) { setMessage('postMessage', error.message, true); }
}

$('postForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await savePost();
    $('postDialog').close();
    await refresh();
  } catch (error) { setMessage('postMessage', error.message, true); }
});

$('postDelete').addEventListener('click', async () => {
  const post = posts.find((p) => p.id === openId);
  const what = post.state === 'done' ? 'Remove it from the history? Nothing changes on Instagram.' : 'Its pictures and video are removed from the service. Parts already on Instagram stay there.';
  if (!confirm(`Delete "${post.title}"? ${what}`)) return;
  try {
    await api('DELETE', `/api/posts/${post.id}`);
    $('postDialog').close();
    await refresh();
  } catch (error) { setMessage('postMessage', error.message, true); }
});

// --- new post --------------------------------------------------------------------------------

// The videos chosen for a new post, each with its first frame and what it will be posted as. One
// video is the Reel and the Story; of two, one is the Reel and the other the Story. The names decide
// first (a name that starts with "story" is the Story video), and the fields change it.
let newClips = [];   // { file, url, role, seconds }

function chooseNewVideos() {
  for (const clip of newClips) URL.revokeObjectURL(clip.url);
  const files = [...$('newFiles').files].filter((file) => IS_VIDEO.test(file.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  newClips = files.map((file) => ({ file, url: URL.createObjectURL(file), role: /^story/i.test(file.name) ? 'story' : 'reel', seconds: null }));
  if (newClips.length === 2 && newClips[0].role === newClips[1].role) newClips[1].role = newClips[0].role === 'reel' ? 'story' : 'reel';
  showNewVideos();
}

function showNewVideos() {
  const box = $('newVideos');
  box.hidden = !newClips.length;
  if (newClips.length > 2) {
    return box.replaceChildren(el('p', { class: 'error-text' }, `A post takes one video for the Reel and one for the Story. You chose ${newClips.length} videos.`));
  }
  const pair = newClips.length === 2;
  box.replaceChildren(...newClips.map((clip) => {
    const uses = pair || clip.role === 'story' ? [clip.role] : ['reel', 'story'];
    const describe = (seconds) => {
      const long = seconds > STORY_MAX_SECONDS;
      if (uses.length === 2) return long ? { text: `Will be the Reel only. ${tooLong()} Choose a second, shorter video for the Story.`, warn: true, noStory: true } : { text: 'This one video will be the Reel and the Story.' };
      if (clip.role === 'reel') return { text: 'Will be the Reel.' };
      if (long) return { text: `${tooLong()} The Story will be switched off.`, warn: true, noStory: true };
      return { text: pair ? 'Will be the Story.' : 'Will be the Story only. This post gets no Reel.' };
    };
    const field = roleField(clip.role, pair, (next) => {
      clip.role = next;
      for (const other of newClips) if (other !== clip) other.role = next === 'reel' ? 'story' : 'reel';
      showNewVideos();
      [...$('newVideos').querySelectorAll('select')][newClips.indexOf(clip)]?.focus();
    });
    return clipCard({ src: clip.url, name: clip.file.name, seconds: clip.seconds, size: clip.file.size, uses, describe, controls: [field], onLength: (seconds) => { clip.seconds = seconds; } });
  }));
}
$('newFiles').addEventListener('change', chooseNewVideos);

$('newPost').addEventListener('click', () => {
  $('newForm').reset();
  chooseNewVideos();
  setMessage('newMessage', '');
  $('newDialog').showModal();
});

$('newForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const files = [...$('newFiles').files];
  if (newClips.length > 2) return setMessage('newMessage', 'Choose at most two videos: one for the Reel and one for the Story.', true);
  const button = $('newCreate');
  button.disabled = true;
  let id = null;
  try {
    const post = await api('POST', '/api/posts', { title: $('newTitle').value, caption: $('newCaption').value });
    id = post.id;
    for (const [i, file] of files.entries()) {
      setMessage('newMessage', `Uploading ${i + 1} of ${files.length}: ${file.name}`);
      const role = newClips.find((clip) => clip.file === file)?.role;
      await api('PUT', `/api/posts/${id}/files/${encodeURIComponent(safeName(file.name))}${role ? `?role=${role}` : ''}`, file);
    }
    await api('POST', `/api/posts/${id}/schedule`, $('newDate').value ? { date: $('newDate').value } : {});
    $('newDialog').close();
    await refresh();
    const first = posts.find((p) => p.id === id)?.parts[0];
    if (first) shown = { year: Number(first.when.slice(0, 4)), month: Number(first.when.slice(5, 7)) - 1 };
    renderCalendar();
    openPost(id);
  } catch (error) {
    if (id) await api('DELETE', `/api/posts/${id}`).catch(() => {});   // no half-made post is left behind
    setMessage('newMessage', error.message, true);
  } finally { button.disabled = false; }
});

// --- settings --------------------------------------------------------------------------------

// The fields that go to /api/config. Secrets are never sent to the page, so their fields start
// empty; an empty secret field means "keep it".
const CONFIG_FIELDS = { instagramToken: 'cfgInstagramToken', instagramUserId: 'cfgInstagramUserId', publicBaseUrl: 'cfgPublicBaseUrl', timeZone: 'cfgTimeZone', webUsername: 'cfgWebUsername', apiToken: 'cfgApiToken' };
const SECRET_FIELDS = new Set(['instagramToken', 'apiToken']);

function fillSettings() {
  const { config, setup } = status;
  $('settingsTime').value = status.settings.time;
  $('settingsOffset').value = status.settings.reelOffsetHours;
  for (const [key, id] of Object.entries(CONFIG_FIELDS)) {
    $(id).value = SECRET_FIELDS.has(key) ? '' : config[key];
    $(id).disabled = config.locked.includes(key);
    $(id).title = $(id).disabled ? 'Given by an environment variable of the container' : '';
  }
  $('cfgInstagramToken').type = 'password';
  $('cfgApiToken').type = 'password';
  $('cfgInstagramToken').placeholder = config.instagramToken ? 'saved — leave empty to keep it' : 'paste the token here';
  $('cfgInstagramTokenHint').textContent = config.instagramToken ? 'A token is saved. It is never shown again; paste a new one to replace it.' : 'From your app at developers.facebook.com, with the permission instagram_content_publish.';
  $('cfgApiToken').placeholder = status.apiToken ? 'saved — leave empty to keep it' : 'not set';
  $('cfgApiTokenHint').textContent = status.apiToken ? 'A token is saved. Scripts send it as "Authorization: Bearer …".' : 'Optional. Without it, scripts use the user name and password.';
  $('cfgApiTokenNew').disabled = config.locked.includes('apiToken');
  $('cfgTimeZoneHint').textContent = `In force: ${status.timeZone}. It is now ${status.now.replace('T', ' ')} there.`;
  const lockedLogin = config.locked.includes('webPassword') || config.locked.includes('webPasswordHash');
  $('cfgNewPassword').value = '';
  $('cfgNewPassword').disabled = lockedLogin;
  $('cfgNewPassword').placeholder = setup.defaultLogin ? 'choose your own, 8 characters or more' : 'leave empty to keep';
  $('cfgCurrentPassword').value = '';
  showCurrentPassword();
  $('settingsProblems').replaceChildren(...config.problems.map((text) => el('li', {}, text)));
  $('settingsProblems').hidden = !config.problems.length;
  showConnections();
}

// The lines at the bottom of Settings that say how the connections are. Touches no field.
function showConnections() {
  const line = (text) => el('p', {}, text);
  $('settingsInfo').replaceChildren(
    line(status.account?.ok ? `Instagram: connected as @${status.account.username}.` : `Instagram: ${status.account?.detail ?? 'not connected'}`),
    line(`Public folder: ${status.publicFolder.detail}`),
    line(`A part that is more than ${status.lateLimitHours} hours late is not posted, but marked as missed.`));
}

// The current password is asked for only when the login is being changed.
function showCurrentPassword() {
  const changing = $('cfgNewPassword').value !== '' || $('cfgWebUsername').value.trim() !== status.config.webUsername;
  $('cfgCurrentPasswordRow').hidden = !changing;
  $('cfgCurrentPassword').required = changing;
}
$('cfgNewPassword').addEventListener('input', showCurrentPassword);
$('cfgWebUsername').addEventListener('input', showCurrentPassword);

$('cfgApiTokenNew').addEventListener('click', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  $('cfgApiToken').value = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  $('cfgApiToken').type = 'text';   // shown once, to copy it into the script
  $('cfgApiToken').select();
  setMessage('settingsMessage', 'Copy the new token now, then save. It is not shown again.');
});

function openSettings() { fillSettings(); setMessage('settingsMessage', ''); if (!$('settingsDialog').open) $('settingsDialog').showModal(); }
$('settingsButton').addEventListener('click', openSettings);
$('setupOpen').addEventListener('click', openSettings);
$('settingsCheck').addEventListener('click', async () => {
  setMessage('settingsMessage', 'Checking…');
  try { await refresh({ fresh: true }); showConnections(); setMessage('settingsMessage', 'Checked.'); } catch (error) { setMessage('settingsMessage', error.message, true); }
});
$('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const changes = {};
  for (const [key, id] of Object.entries(CONFIG_FIELDS)) {
    if ($(id).disabled) continue;
    const value = $(id).value.trim();
    if (SECRET_FIELDS.has(key) ? value !== '' : value !== status.config[key]) changes[key] = value;
  }
  if ($('cfgNewPassword').value) changes.newPassword = $('cfgNewPassword').value;
  if (changes.newPassword !== undefined || changes.webUsername !== undefined) changes.currentPassword = $('cfgCurrentPassword').value;
  $('settingsSave').disabled = true;
  try {
    const time = $('settingsTime').value, reelOffsetHours = Number($('settingsOffset').value);
    if (time !== status.settings.time || reelOffsetHours !== status.settings.reelOffsetHours) await api('PUT', '/api/settings', { time, reelOffsetHours });
    if (Object.keys(changes).length) await api('PUT', '/api/config', changes);
    setMessage('settingsMessage', 'Saved. Checking the connections…');
    await refresh({ fresh: true });
    $('settingsDialog').close();
  } catch (error) { setMessage('settingsMessage', error.message, true); } finally { $('settingsSave').disabled = false; }
});

// What is still to do before the service can post, and before it is safe.
function renderSetup() {
  const { setup, config } = status;
  const todo = [];
  if (setup.defaultLogin) todo.push('Choose your own password. The default login (admin / admin) is still in force.');
  if (!setup.instagram) todo.push('Connect the Instagram account: its access token and account id.');
  if (!setup.publicFolder) todo.push('Enter the internet address of the public folder.');
  for (const problem of config.problems) todo.push(problem);
  $('setupList').replaceChildren(...todo.map((text) => el('li', {}, text)));
  $('setup').hidden = !todo.length;
}

// --- wiring ----------------------------------------------------------------------------------

function move(by) {
  const date = new Date(shown.year, shown.month + by, 1);
  shown = { year: date.getFullYear(), month: date.getMonth() };
  renderCalendar();
}
$('previous').append(icon('left'));
$('next').append(icon('right'));
$('previous').addEventListener('click', () => move(-1));
$('next').addEventListener('click', () => move(1));
$('today').addEventListener('click', () => { shown = { year: Number(status.now.slice(0, 4)), month: Number(status.now.slice(5, 7)) - 1 }; renderCalendar(); });

for (const [button, dialog] of [['postClose', 'postDialog'], ['newClose', 'newDialog'], ['settingsClose', 'settingsDialog']]) {
  $(button).append(icon('close'));
  $(button).addEventListener('click', () => $(dialog).close());
}
$('settingsButton').append(icon('settings'));
$('themeButton').append(icon('theme'));
$('signoutButton').append(icon('signout'));
$('themeButton').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('theme', document.documentElement.dataset.theme); } catch { /* private mode */ }
});
$('signoutButton').addEventListener('click', async () => { await api('POST', '/api/signout'); location.href = '/signin.html'; });

// --- what is being posted right now ----------------------------------------------------------

// What the service did while posting, step by step, between the calendar and the history. The panel
// is there whenever there is something to show, and its heading opens and closes it. It opens by
// itself when a posting starts; after that it stays the way the owner left it.
const ACTIVITY_STAYS_MS = 3 * 60_000;
const activity = { last: 0, lines: [], busy: false, open: null };   // open: null = decide by itself
const clock = (iso) => new Date(iso).toLocaleTimeString('sv-SE', { timeZone: status?.timeZone, hourCycle: 'h23' });

function renderActivity() {
  const lines = activity.lines;
  $('activity').hidden = !lines.length;
  if (!lines.length) return;
  const last = lines.at(-1);
  const recent = Date.now() - new Date(last.at).getTime() < ACTIVITY_STAYS_MS;
  const open = activity.open ?? (activity.busy || recent);
  $('activity').classList.toggle('busy', activity.busy);
  $('activityTitle').textContent = activity.busy ? 'Posting now' : 'Last posting';
  $('activityMark').replaceChildren(icon(activity.busy ? 'publishing' : 'log'));
  // closed, the heading still says where things stand
  $('activitySummary').textContent = open ? '' : `${clock(last.at).slice(0, 5)} · ${last.text}`;
  $('activityToggle').setAttribute('aria-expanded', String(open));
  const list = $('activityLines');
  list.hidden = !open;
  if (!open) return;
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  list.replaceChildren(...lines.map((line) => el('li', { class: line.level }, el('time', {}, clock(line.at)),
    el('span', {}, line.text, line.link ? [' ', el('a', { href: line.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open it on Instagram')] : null))));
  if (atEnd) list.scrollTop = list.scrollHeight;
}

async function pollActivity() {
  let delay = 5000;
  try {
    const data = await api('GET', `/api/activity?after=${activity.last}`);
    const wasBusy = activity.busy;
    if (data.last < activity.last) activity.lines = [];   // the service was restarted
    for (const line of data.lines) {
      // a line that only updates the one before it ("still processing… 40 s") takes its place
      if (line.key && activity.lines.at(-1)?.key === line.key) activity.lines.pop();
      activity.lines.push(line);
    }
    activity.lines = activity.lines.slice(-300);
    activity.last = data.last;
    activity.busy = data.busy;
    if (data.busy && !wasBusy) activity.open = null;      // a new posting opens the panel again
    if (status) renderActivity();
    if (data.lines.length || wasBusy !== data.busy) refresh().catch(() => {});   // the calendar follows
    if (data.busy) delay = 1500;
  } catch { /* the service is restarting, or signed out */ }
  setTimeout(pollActivity, delay);
}
$('activityChevron').append(icon('down'));
$('activityToggle').addEventListener('click', () => {
  activity.open = $('activityToggle').getAttribute('aria-expanded') !== 'true';
  renderActivity();
});

renderLegend();
refresh().then(pollActivity).catch((error) => setPill($('accountPill'), 'bad', 'The service does not answer', error.message));
setInterval(() => refresh().catch(() => {}), 30_000);
