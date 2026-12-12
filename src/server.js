require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const QRCode = require('qrcode');
const db = require('./db');
const tickets = require('./tickets');
const email = require('./email');

email.checkConfig();
const EMAIL_MODE = email.enabled();
if (!EMAIL_MODE) console.warn('WARNING: BREVO_API_KEY is not set, so email verification is OFF. Anyone can get a ticket for any email. Use this for testing only.');

const PORT = process.env.PORT || 3000;
const PRIVACY_VERSION = '2026-12'; // change this when public/privacy.html changes in a way people should re-agree to

try {
  if (fs.readFileSync(path.join(__dirname, '..', 'public', 'privacy.html'), 'utf8').includes('[[')) {
    console.warn('WARNING: public/privacy.html still contains [[placeholders]]. Fill them in before sharing the registration link.');
  }
} catch { /* page missing: nothing to check */ }
const STAFF_CODE =
  process.env.STAFF_CODE ||
  (() => {
    const temp = crypto.randomBytes(3).toString('hex');
    console.log(`STAFF_CODE not set. Temporary staff code for this run: ${temp}`);
    return temp;
  })();

const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
app.use(express.json({ limit: '300kb' }));

// ---- helpers ---------------------------------------------------------------
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const cleanGate = (g) => String(g || 'Gate').trim().slice(0, 40) || 'Gate';

function staffOnly(req, res, next) {
  const given = Buffer.from(String(req.get('x-staff-code') || ''));
  const want = Buffer.from(STAFF_CODE);
  if (given.length === want.length && crypto.timingSafeEqual(given, want)) return next();
  res.status(401).json({ error: 'Wrong staff code' });
}

async function ticketPayload(row) {
  const code = tickets.makeCode(row.id);
  const qr = await QRCode.toDataURL(code, { margin: 2, width: 360, errorCorrectionLevel: 'M' });
  return { ticketId: row.id, name: row.name, code, qr };
}

function scanResponse(r) {
  if (r.result === 'ENTERED') return { ok: true, name: r.name };
  if (r.result === 'DUPLICATE') return { ok: false, reason: 'ALREADY_USED', name: r.name, at: r.firstEntryAt, gate: r.firstGate };
  return { ok: false, reason: 'NOT_FOUND' };
}

// ---- public API ------------------------------------------------------------
app.get('/api/public-key', (req, res) => res.json({ publicKey: tickets.PUBLIC_KEY }));

const registerLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: Number(process.env.REGISTER_LIMIT || 30),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registrations from this network. Try again in a few minutes.' },
});

app.post('/api/register', registerLimit, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 100);
  const address = String(req.body.email || '').trim().toLowerCase().slice(0, 200);
  const phone = String(req.body.phone || '').trim().slice(0, 30) || null;
  if (!name) return res.status(400).json({ error: 'Enter your name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return res.status(400).json({ error: 'Enter a valid email address.' });

  const token = crypto.randomBytes(24).toString('base64url');
  if (req.body.consent !== true) return res.status(400).json({ error: 'Please tick the box to agree to the privacy notice.' });

  const inserted = await db.pool.query(
    `INSERT INTO tickets (id, name, email, phone, access_token, consent_at, consent_version)
     VALUES ($1, $2, $3, $4, $5, now(), $6)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [crypto.randomUUID(), name, address, phone, token, PRIVACY_VERSION]
  );

  if (!EMAIL_MODE) { // testing only: no email provider configured
    if (!inserted.rowCount) return res.status(409).json({ error: 'This email already has a ticket (testing mode).' });
    return res.json({ ok: true, ticketUrl: `/ticket.html?k=${token}` });
  }

  // The ticket is NEVER returned here. It goes only to the inbox, so a made-up or
  // someone else's email address gets the person nothing. The answer is the same
  // whether the email was new or already registered.
  const claim = await db.pool.query(
    `UPDATE tickets SET access_token = COALESCE(access_token, $2), email_sent_at = now()
      WHERE email = $1 AND (email_sent_at IS NULL OR email_sent_at < now() - interval '60 seconds')
      RETURNING id, name, access_token`,
    [address, token]
  );
  if (claim.rowCount) {
    const t = claim.rows[0];
    try {
      await email.sendTicketEmail({ to: address, name: t.name, token: t.access_token });
    } catch (err) {
      console.error('Sending email failed:', err.message);
      await db.pool.query('UPDATE tickets SET email_sent_at = NULL WHERE id = $1', [t.id]);
      return res.status(502).json({ error: 'We could not send the email right now. Check the address and try again in a minute.' });
    }
  }
  res.json({ ok: true });
}));

// The ticket page calls this with the secret from the emailed link.
app.get('/api/ticket', wrap(async (req, res) => {
  const key = String(req.get('x-ticket-key') || '');
  const { rows } = key.length >= 20 && key.length <= 80
    ? await db.pool.query('SELECT id, name FROM tickets WHERE access_token = $1', [key])
    : { rows: [] };
  if (!rows.length) return res.status(404).json({ error: 'This ticket link is not valid. Register again to get a new email.' });
  res.set('Cache-Control', 'no-store');
  res.json(await ticketPayload(rows[0]));
}));

// ---- staff API (scanner + dashboard) ---------------------------------------
app.post('/api/auth', staffOnly, (req, res) => res.json({ ok: true }));

// Online scan: one request, one instant answer.
app.post('/api/checkin', staffOnly, wrap(async (req, res) => {
  const ticketId = tickets.parseCode(req.body.code);
  if (!ticketId) return res.json({ ok: false, reason: 'INVALID' });
  const r = await db.recordScan({
    scanId: String(req.body.scanId || crypto.randomUUID()).slice(0, 64),
    ticketId,
    gate: cleanGate(req.body.gate),
    scannedAt: new Date(),
    reconcile: false,
  });
  res.json(scanResponse(r));
}));

// Offline scans uploaded after the network came back.
app.post('/api/sync', staffOnly, wrap(async (req, res) => {
  const now = new Date();
  const scans = (Array.isArray(req.body.scans) ? req.body.scans : []).slice(0, 500).map((s) => {
    let t = new Date(s.scannedAt);
    if (isNaN(t) || t > now) t = now; // a wrong phone clock can't claim the future
    return { ...s, t };
  });
  scans.sort((a, b) => a.t - b.t);

  const results = [];
  for (const s of scans) {
    const ticketId = tickets.parseCode(s.code);
    if (!ticketId) { results.push({ scanId: s.scanId, ok: false, reason: 'INVALID' }); continue; }
    const r = await db.recordScan({
      scanId: String(s.scanId || crypto.randomUUID()).slice(0, 64),
      ticketId,
      gate: cleanGate(s.gate),
      scannedAt: s.t,
      reconcile: true,
    });
    results.push({ scanId: s.scanId, ...scanResponse(r) });
  }
  res.json({ results });
}));

// Ids already inside: lets an offline scanner reject known-used tickets.
app.get('/api/used', staffOnly, wrap(async (req, res) => {
  const { rows } = await db.pool.query('SELECT id FROM tickets WHERE checked_in_at IS NOT NULL');
  res.json({ ids: rows.map((r) => r.id) });
}));

app.get('/api/stats', staffOnly, wrap(async (req, res) => {
  const q = (sql) => db.pool.query(sql);
  const [totals, gates, recent, dupes] = await Promise.all([
    q('SELECT count(*)::int AS registered, count(checked_in_at)::int AS inside FROM tickets'),
    q('SELECT gate, count(*)::int AS n FROM tickets WHERE checked_in_at IS NOT NULL GROUP BY gate ORDER BY gate'),
    q('SELECT name, gate, checked_in_at FROM tickets WHERE checked_in_at IS NOT NULL ORDER BY checked_in_at DESC LIMIT 10'),
    q(`SELECT count(*)::int AS n FROM scans WHERE result = 'DUPLICATE'`),
  ]);
  res.json({ ...totals.rows[0], gates: gates.rows, recent: recent.rows, duplicates: dupes.rows[0].n });
}));

function csvCell(v) {
  let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

app.get('/api/export.csv', staffOnly, wrap(async (req, res) => {
  const where = req.query.all ? '' : 'WHERE checked_in_at IS NOT NULL';
  const { rows } = await db.pool.query(
    `SELECT name, email, phone, created_at, checked_in_at, gate FROM tickets ${where} ORDER BY checked_in_at NULLS LAST, name`
  );
  const head = 'name,email,phone,registered_at,checked_in_at,gate';
  const body = rows.map((r) => [r.name, r.email, r.phone, r.created_at, r.checked_in_at, r.gate].map(csvCell).join(','));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="attendees.csv"' });
  res.send([head, ...body].join('\n'));
}));

// ---- static files ----------------------------------------------------------
// Browser libraries come from node_modules so the scanner works with no CDN.
const nm = (...p) => path.join(__dirname, '..', 'node_modules', ...p);
app.get('/vendor/nacl-fast.min.js', (req, res) => res.sendFile(nm('tweetnacl', 'nacl-fast.min.js')));
app.get('/vendor/html5-qrcode.min.js', (req, res) => res.sendFile(nm('html5-qrcode', 'html5-qrcode.min.js')));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

db.init()
  .then(() => app.listen(PORT, () => console.log(`Fest Check-in running at http://localhost:${PORT}`)))
  .catch((e) => { console.error('Could not start. Is DATABASE_URL correct and Postgres running?\n', e.message); process.exit(1); });
