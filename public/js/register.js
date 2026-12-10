const form = document.getElementById('form');
const errorBox = document.getElementById('error');
const submit = document.getElementById('submit');

const saved = localStorage.getItem('fest_ticket');
if (saved) {
  document.getElementById('again').hidden = false;
  document.getElementById('again-link').href = '/ticket.html?id=' + encodeURIComponent(saved);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  submit.disabled = true;
  try {
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Registration failed.');
    localStorage.setItem('fest_ticket', data.ticketId);
    location.href = '/ticket.html?id=' + encodeURIComponent(data.ticketId);
  } catch (err) {
    errorBox.textContent = err.message === 'Failed to fetch' ? 'No connection. Check your internet and try again.' : err.message;
    errorBox.hidden = false;
    submit.disabled = false;
  }
});
