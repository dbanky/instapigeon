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
  failed: '<path d="M8 3v6"/><circle cx="8" cy="12.3" r="0.6" fill="currentColor"/>',
  publishing: '<path d="M8 2.5a5.5 5.5 0 1 0 5.5 5.5"/>',
  left: '<path d="M10 3L5 8l5 5"/>', right: '<path d="M6 3l5 5-5 5"/>', close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  settings: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4"/>',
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
const niceWhen = (when) => `${Number(when.slice(8, 10))} ${MONTHS[Number(when.slice(5, 7)) - 1].slice(0, 3)} ${when.slice(0, 4)}, ${when.slice(11)}`;

// --- state -----------------------------------------------------------------------------------

let posts = [];
let status = null;
let shown = null;        // { year, month } of the calendar, month 0-11
let openId = null;       // the post in the dialog

async function refresh({ fresh = false } = {}) {
  const [postData, statusData] = await Promise.all([api('GET', '/api/posts'), api('GET', `/api/status${fresh ? '?fresh=1' : ''}`)]);
  posts = postData.posts;
  status = statusData;
  if (!shown) shown = { year: Number(status.now.slice(0, 4)), month: Number(status.now.slice(5, 7)) - 1 };
  renderHeader();
  renderCalendar();
  renderAttention();
  renderHistory();
  if (openId && $('postDialog').open && !document.activeElement?.closest?.('#postDialog input, #postDialog textarea')) {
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
    setPill($('accountPill'), 'bad', 'Instagram not connected', account?.detail);
  }
  const kind = publicFolder.ok === true ? 'ok' : publicFolder.ok === false ? 'bad' : 'unsure';
  setPill($('folderPill'), kind, publicFolder.ok === false ? 'Public folder problem' : 'Public folder', publicFolder.detail);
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
  const mark = state === 'published' || state === 'failed' || state === 'publishing' ? state : part.kind;
  return el('button', {
    type: 'button', class: `chip ${state}`, title: `${kindLabel(part)} · ${STATE_NAME[state]} · ${post.title}`,
    'aria-label': `${part.when.slice(11)} ${kindLabel(part)}, ${STATE_NAME[state]}: ${post.title}`,
    on: { click: () => openPost(post.id) },
  }, icon(mark), el('span', { class: 'time' }, part.when.slice(11)), el('span', { class: 'title' }, post.title));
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
  $('historyCount').textContent = rows.length ? `· ${rows.length}` : '· nothing yet';
  $('historyRows').replaceChildren(...rows.map(({ post, part }) => el('tr', {},
    el('td', {}, new Date(part.publishedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
    el('td', {}, kindLabel(part)),
    el('td', { class: 'wide' }, post.title),
    el('td', {}, part.link ? el('a', { href: part.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open') : '—'))));
}

// --- the post dialog -------------------------------------------------------------------------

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
    ? el('span', { class: 'when small muted' }, part.publishedAt ? new Date(part.publishedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')
    : el('span', { class: 'when row' },
      el('input', { type: 'date', value: part.when.slice(0, 10), 'data-kind': part.kind, 'data-field': 'date', 'aria-label': `${kindLabel(part)} date`, required: true }),
      el('input', { type: 'time', value: part.when.slice(11), 'data-kind': part.kind, 'data-field': 'time', 'aria-label': `${kindLabel(part)} time`, required: true }));
  const action = part.status === 'published'
    ? (part.link ? el('a', { class: 'action do', href: part.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open') : el('span'))
    : el('button', { type: 'button', class: 'action do', disabled: part.status === 'publishing', on: { click: () => postNow(post, part) } }, 'Post now');
  return el('div', { class: 'part' }, toggle,
    el('div', { class: 'what' }, el('strong', {}, icon(part.kind), kindLabel(part)), el('span', { class: 'small muted' }, count),
      el('span', { class: `state ${state}` }, STATE_NAME[state])),
    when, action,
    part.error && part.status === 'failed' ? el('p', { class: 'error-text' }, part.error) : null);
}

function fillPost(post) {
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
  $('newDate').min = status.now.slice(0, 10);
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
    const post = await api('POST', '/api/posts', { title: $('newTitle').value, caption: $('newCaption').value });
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

function fillSettings() {
  $('settingsTime').value = status.settings.time;
  $('settingsOffset').value = status.settings.reelOffsetDays;
  const line = (text) => el('p', {}, text);
  $('settingsInfo').replaceChildren(
    line(`Times are in the service's time zone: ${status.timeZone}. It is now ${status.now.replace('T', ' ')} there.`),
    line(`Public address: ${status.publicFolder.baseUrl} — ${status.publicFolder.detail}`),
    line(status.account?.ok ? `Instagram: connected as @${status.account.username}.` : `Instagram: ${status.account?.detail ?? 'not connected'}`),
    line(`A part that is more than ${status.lateLimitHours} hours late is not posted, but marked as missed.`),
    line(`API token for uploads: ${status.apiToken ? 'set' : 'not set (scripts can use the web login as HTTP Basic)'}.`),
    line(`Version ${status.version}`));
}

$('settingsButton').addEventListener('click', () => { fillSettings(); setMessage('settingsMessage', ''); $('settingsDialog').showModal(); });
$('settingsCheck').addEventListener('click', async () => {
  setMessage('settingsMessage', 'Checking…');
  try { await refresh({ fresh: true }); fillSettings(); setMessage('settingsMessage', 'Checked.'); } catch (error) { setMessage('settingsMessage', error.message, true); }
});
$('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('PUT', '/api/settings', { time: $('settingsTime').value, reelOffsetDays: Number($('settingsOffset').value) });
    $('settingsDialog').close();
    await refresh();
  } catch (error) { setMessage('settingsMessage', error.message, true); }
});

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

renderLegend();
refresh().catch((error) => setPill($('accountPill'), 'bad', 'The service does not answer', error.message));
setInterval(() => refresh().catch(() => {}), 30_000);
