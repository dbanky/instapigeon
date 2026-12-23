const form = document.getElementById('form');
const message = document.getElementById('message');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  message.textContent = '';
  const response = await fetch('/api/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: form.username.value, password: form.password.value }),
  }).catch(() => null);
  if (response?.ok) { location.href = '/'; return; }
  const data = await response?.json().catch(() => null);
  message.textContent = data?.error ?? 'The service did not answer.';
});

// A new installation still has the default login; say so, for as long as that is true.
fetch('/api/signin').then((r) => r.json()).then((info) => { document.getElementById('firstTime').hidden = !info.defaultLogin; }).catch(() => {});
