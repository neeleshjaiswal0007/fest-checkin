(() => {
  const $ = (id) => document.getElementById(id);
  let staff = localStorage.getItem('fest_staff') || '';
  let timer = null;

  function fill(el, items, empty) {
    const rows = items.map(([a, b]) => {
      const row = document.createElement('div');
      row.className = 'row';
      const left = document.createElement('span'); left.textContent = a; // textContent: names are user input
      const right = document.createElement('span'); right.textContent = b;
      row.append(left, right);
      return row;
    });
    if (!rows.length) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = empty; rows.push(p); }
    el.replaceChildren(...rows);
  }

  function showLogin(message) {
    clearInterval(timer);
    $('board').hidden = true;
    $('login').hidden = false;
    if (message) { $('login-error').textContent = message; $('login-error').hidden = false; }
  }

  async function load() {
    try {
      const res = await fetch('/api/stats', { headers: { 'x-staff-code': staff } });
      if (res.status === 401) return showLogin('Wrong staff code.');
      const s = await res.json();
      $('inside').textContent = s.inside;
      $('registered').textContent = s.registered;
      $('dupes').textContent = s.duplicates;
      fill($('gates'), s.gates.map((g) => [g.gate, g.n]), 'No entries yet.');
      fill($('recent'), s.recent.map((r) => [r.name, `${r.gate}, ${new Date(r.checked_in_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`]), 'Nobody has entered yet.');
      $('stale').hidden = true;
    } catch {
      $('stale').hidden = false;
    }
  }

  function startBoard() {
    $('login').hidden = true;
    $('board').hidden = false;
    load();
    timer = setInterval(load, 3000);
  }

  async function download(url, filename) {
    const res = await fetch(url, { headers: { 'x-staff-code': staff } });
    if (!res.ok) return alert('Could not download. Check your connection.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  $('export').addEventListener('click', () => download('/api/export.csv', 'attendees.csv'));
  $('export-all').addEventListener('click', () => download('/api/export.csv?all=1', 'all-registrations.csv'));
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    staff = $('code').value.trim();
    const res = await fetch('/api/auth', { method: 'POST', headers: { 'x-staff-code': staff } }).catch(() => null);
    if (!res) return showLogin('No connection.');
    if (res.status === 401) return showLogin('Wrong staff code.');
    localStorage.setItem('fest_staff', staff);
    startBoard();
  });

  if (staff) startBoard(); else showLogin();
})();
