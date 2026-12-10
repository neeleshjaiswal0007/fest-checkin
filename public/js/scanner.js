(() => {
  const $ = (id) => document.getElementById(id);
  let staff = localStorage.getItem('fest_staff') || '';
  let gate = localStorage.getItem('fest_gate') || '';
  let publicKey = null;      // base64 public key, cached for offline checks
  let used = new Set();      // ticket ids known to be inside (server list + this phone's offline scans)
  let queue = [];            // offline scans waiting to sync
  let scanner = null, running = false, busy = false, syncing = false, hideTimer = null, wakeLock = null;
  let last = { text: '', at: 0 };

  const good = (detail) => ({ ok: true, title: 'YES', detail });
  const bad = (detail) => ({ ok: false, title: 'NO', detail });
  const clock = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // ---- server calls ---------------------------------------------------------
  async function post(path, body, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-staff-code': staff },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      if (res.status === 401) throw Object.assign(new Error('Wrong staff code.'), { status: 401 });
      if (!res.ok) throw new Error('Server error ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function refreshCaches() {
    if (!navigator.onLine) return;
    try {
      publicKey = (await (await fetch('/api/public-key')).json()).publicKey;
      await kv.set('pub', publicKey);
      const res = await fetch('/api/used', { headers: { 'x-staff-code': staff } });
      if (res.ok) {
        const { ids } = await res.json();
        used = new Set([...used, ...ids, ...queue.map((q) => q.ticketId)]);
        await kv.set('used', [...used]);
      }
    } catch { /* offline or flaky: keep what we have */ }
  }

  // ---- checking one ticket --------------------------------------------------
  async function check(text) {
    if (!publicKey) return bad('Open this page online once to load the ticket key.');
    const ticketId = FestVerify.verify(text, publicKey);
    if (!ticketId) return bad('Fake or damaged ticket.');

    const scanId = crypto.randomUUID();
    if (navigator.onLine) {
      try {
        const r = await post('/api/checkin', { code: text, gate, scanId }, 2500);
        if (r.ok || r.reason === 'ALREADY_USED') { used.add(ticketId); kv.set('used', [...used]); }
        if (r.ok) return good('Welcome, ' + r.name);
        if (r.reason === 'ALREADY_USED') return bad(`${r.name}: already used at ${clock(r.at)} (${r.gate})`);
        return bad(r.reason === 'NOT_FOUND' ? 'Ticket is not in the system.' : 'Fake or damaged ticket.');
      } catch (e) {
        if (e.status === 401) return bad('Staff code changed. Log in again.');
        // network problem: fall through to offline mode
      }
    }

    // Offline: the signature is genuine, so let them in and remember the scan for later.
    if (used.has(ticketId)) return bad('Already used (seen earlier on this phone or at last sync).');
    used.add(ticketId);
    queue.push({ scanId, code: text, ticketId, gate, scannedAt: new Date().toISOString() });
    await Promise.all([kv.set('queue', queue), kv.set('used', [...used])]);
    updateStatus();
    return good('Valid ticket. Saved offline, will sync.');
  }

  // ---- sync -----------------------------------------------------------------
  async function sync() {
    if (syncing || !queue.length || !navigator.onLine) return;
    syncing = true;
    try {
      const { results } = await post('/api/sync', { scans: queue.slice() }, 15000);
      const done = new Set(results.map((r) => r.scanId));
      const dupes = results.filter((r) => r.reason === 'ALREADY_USED').length;
      queue = queue.filter((q) => !done.has(q.scanId));
      await kv.set('queue', queue);
      if (dupes) note(`${dupes} offline scan(s) turned out to be duplicates. Check the dashboard.`);
    } catch { /* still offline: try again on the next tick */ }
    syncing = false;
    updateStatus();
  }

  // ---- UI -------------------------------------------------------------------
  function show(r) {
    clearTimeout(hideTimer);
    $('result').className = 'result ' + (r.ok ? 'ok' : 'bad');
    $('r-title').textContent = r.title;
    $('r-detail').textContent = r.detail;
    $('result').hidden = false;
    navigator.vibrate?.(r.ok ? 60 : [80, 60, 80]);
    hideTimer = setTimeout(hide, 1800);
  }
  function hide() { clearTimeout(hideTimer); $('result').hidden = true; busy = false; }
  function note(msg) { $('note').textContent = msg; $('note').hidden = false; }

  function updateStatus() {
    const on = navigator.onLine;
    $('net').textContent = on ? 'Online' : 'Offline';
    $('net').classList.toggle('off', !on);
    $('queue').hidden = !queue.length;
    $('queue').textContent = queue.length + ' waiting to sync';
  }

  async function onScan(text) {
    const now = Date.now();
    if (busy || (text === last.text && now - last.at < 3000)) return;
    busy = true;
    last = { text, at: now };
    try { show(await check(text)); } catch { show(bad('Could not check this ticket. Scan again.')); }
  }

  function cameraMessage(e) {
    const s = String((e && (e.name || e.message)) || e);
    if (/NotAllowed|Permission/i.test(s)) return 'Camera is blocked. iPhone: Settings > Safari > Camera > Allow. Android: tap the lock icon in the address bar > Permissions > Camera. Then reload.';
    if (/NotFound|Devices/i.test(s)) return 'No camera found on this device.';
    if (/NotReadable|Track/i.test(s)) return 'Another app is using the camera. Close it and try again.';
    return 'The camera could not start: ' + s;
  }

  async function startCamera() {
    $('cam-error').hidden = true;
    try {
      scanner = scanner || new Html5Qrcode('reader', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });
      await scanner.start({ facingMode: 'environment' }, { fps: 12, qrbox: { width: 240, height: 240 } }, onScan, () => {});
      running = true;
      $('toggle').textContent = 'Stop camera';
      navigator.wakeLock?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
    } catch (e) {
      $('cam-error').textContent = cameraMessage(e);
      $('cam-error').hidden = false;
    }
  }

  async function stopCamera() {
    try { await scanner?.stop(); } catch { /* already stopped */ }
    running = false;
    wakeLock?.release?.().catch(() => {});
    $('toggle').textContent = 'Start camera';
  }

  function showPanel() {
    $('login').hidden = true;
    $('panel').hidden = false;
    $('gate-label').textContent = gate;
    updateStatus();
  }

  $('toggle').addEventListener('click', () => (running ? stopCamera() : startCamera())); // button tap = the user gesture iOS needs
  $('result').addEventListener('click', hide);
  $('switch').addEventListener('click', async () => {
    await stopCamera();
    $('panel').hidden = true;
    $('login').hidden = false;
  });

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('login-error');
    err.hidden = true;
    const code = $('code').value.trim();
    try {
      const res = await fetch('/api/auth', { method: 'POST', headers: { 'x-staff-code': code } });
      if (res.status === 401) throw new Error('Wrong staff code.');
      if (!res.ok) throw new Error('Server error. Try again.');
    } catch (ex) {
      err.textContent = ex.message === 'Failed to fetch' ? 'No connection. Log in once while online.' : ex.message;
      err.hidden = false;
      return;
    }
    staff = code;
    gate = $('gate').value.trim() || 'Gate';
    localStorage.setItem('fest_staff', staff);
    localStorage.setItem('fest_gate', gate);
    showPanel();
    refreshCaches();
  });

  window.addEventListener('online', () => { updateStatus(); sync(); });
  window.addEventListener('offline', updateStatus);

  // ---- start ----------------------------------------------------------------
  (async () => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    publicKey = (await kv.get('pub')) || null;
    queue = (await kv.get('queue')) || [];
    used = new Set([...((await kv.get('used')) || []), ...queue.map((q) => q.ticketId)]);
    if (gate) $('gate').value = gate;
    if (staff && gate) showPanel();
    await refreshCaches();
    sync();
    setInterval(async () => { await sync(); await refreshCaches(); }, 10000);
  })();
})();
