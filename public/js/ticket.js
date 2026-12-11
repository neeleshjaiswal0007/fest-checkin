(async () => {
  const key = new URLSearchParams(location.search).get('k');
  const err = document.getElementById('error');
  try {
    if (!key) throw new Error('Open the ticket link from your email.');
    const res = await fetch('/api/ticket', { headers: { 'x-ticket-key': key } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load your ticket.');
    document.getElementById('qr').src = data.qr;
    document.getElementById('download').href = data.qr;
    document.getElementById('name').textContent = data.name;
    document.getElementById('ticket').hidden = false;
    localStorage.setItem('fest_key', key);
  } catch (e) {
    err.textContent = e.message === 'Failed to fetch' ? 'No connection. Reconnect and reload this page.' : e.message;
    err.hidden = false;
  }
})();
