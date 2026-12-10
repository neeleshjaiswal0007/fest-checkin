(async () => {
  const id = new URLSearchParams(location.search).get('id');
  const err = document.getElementById('error');
  try {
    const res = await fetch('/api/ticket/' + encodeURIComponent(id || ''));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load your ticket.');
    document.getElementById('qr').src = data.qr;
    document.getElementById('download').href = data.qr;
    document.getElementById('name').textContent = data.name;
    document.getElementById('ticket').hidden = false;
    localStorage.setItem('fest_ticket', data.ticketId);
  } catch (e) {
    err.textContent = e.message === 'Failed to fetch' ? 'No connection. Reconnect and reload this page.' : e.message;
    err.hidden = false;
  }
})();
