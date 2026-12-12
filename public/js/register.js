const form = document.getElementById('form');
const errorBox = document.getElementById('error');
const submit = document.getElementById('submit');

const savedKey = localStorage.getItem('fest_key');
if (savedKey) {
  document.getElementById('again').hidden = false;
  document.getElementById('again-link').href = '/ticket.html?k=' + encodeURIComponent(savedKey);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  submit.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(form));
    body.consent = form.elements.consent.checked;
    if (!body.consent) throw new Error('Please tick the box to agree to the privacy notice.');
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed.');
    if (data.ticketUrl) { location.href = data.ticketUrl; return; } // testing mode (no email set up)
    document.getElementById('sent-to').textContent = body.email;   // textContent: never insert user text as HTML
    document.getElementById('sent').hidden = false;
    form.hidden = true;
    document.getElementById('again').hidden = true;
  } catch (err) {
    errorBox.textContent = err.message === 'Failed to fetch' ? 'No connection. Check your internet and try again.' : err.message;
    errorBox.hidden = false;
    submit.disabled = false;
  }
});
