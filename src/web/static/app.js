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

// Puts a calendar button beside a date field. It opens the browser's own date picker; the day chosen
// there is written into the field as YYYY-MM-DD, as if it had been typed.
function withPicker(field) {
  const picker = el('input', { type: 'date', class: 'date-picker', tabIndex: -1, 'aria-hidden': 'true' });
  const button = el('button', { type: 'button', class: 'icon-button date-button', title: 'Choose the day on a calendar', 'aria-label': 'Choose the day on a calendar' }, icon('calendar'));
  button.addEventListener('click', () => {
    picker.value = /^\d{4}-\d{2}-\d{2}$/.test(field.value) ? field.value : '';
    picker.min = todayIs();
    try { picker.showPicker(); } catch { picker.focus(); picker.click(); }   // older browsers
  });
  picker.addEventListener('change', (event) => {
    event.stopPropagation();   // the hidden field is not part of the form; the visible one reports the change
    if (!picker.value) return;
    field.value = picker.value;
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
  });
  picker.addEventListener('input', (event) => event.stopPropagation());
  const wrap = el('span', { class: 'date-field' });
  field.replaceWith(wrap);
  wrap.append(field, button, picker);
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
  if (openId && $('postDialog').open && !postEdited) {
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

function chip({ post, part }) {
  const state = stateOf(part);
  // The icon always says what it is; a second mark at the end says what happened to it.
  const mark = state === 'published' || state === 'failed' || state === 'publishing' ? el('span', { class: 'mark' }, icon(state)) : null;
  return el('button', {
    type: 'button', class: `chip ${state}`, title: `${kindLabel(part)} · ${STATE_NAME[state]} · ${post.title}`,
    'aria-label': `${part.when.slice(11)} ${kindLabel(part)}, ${STATE_NAME[state]}: ${post.title}`,
    on: { click: () => openPost(post.id) },
  }, icon(part.kind), el('span', { class: 'time' }, part.when.slice(11)), el('span', { class: 'title' }, post.title), mark);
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
    item('published', 'Published'), item('failed', 'Failed'), el('span', {}, 'Crossed out: switched off'));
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

// --- location --------------------------------------------------------------------------------

// The place a post is tagged with: the chosen one, with a way to take it off, and a search to choose
// another. Instagram knows a place by an id; the search finds it by name, and an id that is already
// known can be typed in directly. `changed` runs when the owner chooses or removes a place.
function locationField(host, changed = () => {}) {
  let chosen = null;
  let locked = false;
  const current = el('div', { class: 'location-current' });
  const query = el('input', { type: 'text', maxLength: 100, placeholder: 'Place name or location id', autocomplete: 'off', 'aria-label': 'Search for a location' });
  const button = el('button', { type: 'button', class: 'action' }, 'Search');
  const results = el('ul', { class: 'location-results', hidden: true });
  const message = el('p', { class: 'muted small', 'aria-live': 'polite' });
  const hint = 'Goes on the photo, the carousel and the Reel. Instagram takes no location on a Story that is posted for you.';

  function show() {
    current.replaceChildren(icon('place'), chosen
      ? el('span', { class: 'location-name' }, chosen.name || 'Location', el('span', { class: 'muted small' }, ` · id ${chosen.id}`))
      : el('span', { class: 'muted' }, 'No location'));
    if (chosen && !locked) current.append(el('button', { type: 'button', class: 'linklike small', on: { click: () => choose(null) } }, 'Remove'));
    search.hidden = locked;
    message.hidden = locked;
  }
  function choose(place) {
    chosen = place;
    results.hidden = true;
    query.value = '';
    message.textContent = hint;
    show();
    changed();
  }
  async function find() {
    const text = query.value.trim();
    if (!text) return;
    if (/^\d+$/.test(text)) return choose({ id: text, name: '' });   // an id that is already known
    button.disabled = true;
    message.textContent = 'Searching…';
    try {
      const { locations } = await api('GET', `/api/locations?q=${encodeURIComponent(text)}`);
      results.replaceChildren(...locations.map((place) => el('li', {}, el('button', { type: 'button', on: { click: () => choose({ id: place.id, name: place.name }) } },
        el('strong', {}, place.name, place.verified ? el('span', { class: 'verified', title: 'Verified Page' }, icon('published')) : null),
        el('span', { class: 'muted small' }, place.where || 'no address given')))));
      results.hidden = !locations.length;
      message.textContent = locations.length ? 'Choose the place that is meant.' : 'Instagram knows no place with an address by that name. Try another spelling, or the name in the local language.';
    } catch (error) {
      results.hidden = true;
      message.textContent = error.message;
    } finally { button.disabled = false; }
  }
  button.addEventListener('click', find);
  query.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); find(); } });   // Enter searches; it does not save the post

  const search = el('div', { class: 'row location-search' }, query, button);
  host.replaceChildren(el('span', { class: 'location-label' }, 'Location'), current, search, results, message);
  message.textContent = hint;
  show();
  return {
    get: () => chosen,
    // Shows the place of a post; `lock` when it can no longer change.
    set(place, lock = false) {
      chosen = place ? { id: place.id, name: place.name ?? '' } : null;
      locked = lock;
      results.hidden = true;
      query.value = '';
      message.textContent = hint;
      show();
    },
  };
}
const sameLocation = (a, b) => (a?.id ?? '') === (b?.id ?? '') && (a?.name ?? '') === (b?.name ?? '');

// --- the post dialog -------------------------------------------------------------------------

const postLocation = locationField($('postLocation'), () => { postEdited = true; });
const newLocation = locationField($('newLocation'));

function partRow(post, part) {
  const state = stateOf(part);
  const locked = part.status === 'published' || part.status === 'publishing';
  const seconds = post.files.find((f) => f.type === 'video')?.seconds;
  const count = part.kind === 'carousel' ? `${part.files} picture${part.files === 1 ? '' : 's'}`
    : part.kind === 'story' ? (part.note && !part.enabled ? part.note : 'visible for 24 hours')
      : seconds ? `video, ${Math.round(seconds)} s` : 'video';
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
  $('postMedia').replaceChildren(...post.files.map((file) => {
    const src = `/api/posts/${post.id}/files/${encodeURIComponent(file.name)}`;
    return file.type === 'video'
      ? el('video', { src, controls: true, preload: 'metadata', muted: true })
      : el('img', { src, alt: file.alt || file.name, loading: 'lazy' });
  }));
  $('postMedia').hidden = !post.files.length;
  postLocation.set(post.location, done || post.parts.some((p) => p.status === 'publishing'));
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

for (const type of ['input', 'change']) $('postForm').addEventListener(type, () => { postEdited = true; });

async function savePost() {
  const post = posts.find((p) => p.id === openId);
  const changes = {};
  if ($('postTitle').value !== post.title) changes.title = $('postTitle').value;
  if (!$('postCaption').readOnly && $('postCaption').value !== post.caption) changes.caption = $('postCaption').value;
  if (!sameLocation(postLocation.get(), post.location)) changes.location = postLocation.get();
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

$('newPost').addEventListener('click', () => {
  $('newForm').reset();
  newLocation.set(null);
  setMessage('newMessage', '');
  $('newDialog').showModal();
});

$('newForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const files = [...$('newFiles').files];
  const button = $('newCreate');
  button.disabled = true;
  let id = null;
  try {
    const post = await api('POST', '/api/posts', { title: $('newTitle').value, caption: $('newCaption').value, location: newLocation.get() });
    id = post.id;
    for (const [i, file] of files.entries()) {
      setMessage('newMessage', `Uploading ${i + 1} of ${files.length}: ${file.name}`);
      const name = file.name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[^A-Za-z0-9]+/, '');
      await api('PUT', `/api/posts/${id}/files/${encodeURIComponent(name)}`, file);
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
