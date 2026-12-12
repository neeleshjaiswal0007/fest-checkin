// npm run test:email
// Starts the server on port 3055 with a FAKE email provider, then checks that a ticket can only
// be obtained from the emailed link. Uses your DATABASE_URL and cleans up after itself.
require('dotenv').config();
const http = require('http');
const { spawn } = require('child_process');
const db = require('../src/db');

const PORT = 3055, FAKE_PORT = 3056, BASE = `http://localhost:${PORT}`;
const MAIL = '@email-test.invalid';
const sent = [];
let failNext = false;
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (failNext) { failNext = false; res.writeHead(500); return res.end('{"message":"simulated outage"}'); }
    sent.push({ key: req.headers['api-key'], ...JSON.parse(body) });
    res.writeHead(201, { 'content-type': 'application/json' });
    res.end('{"messageId":"test"}');
  });
});

const register = (name, email, consent = true) =>
  fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, email, consent }) })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
const ticket = (key) => fetch(BASE + '/api/ticket', { headers: key ? { 'x-ticket-key': key } : {} });
const tokenFrom = (mail) => new URL(mail.textContent.match(/https?:\/\/\S+/)[0]).searchParams.get('k');

(async () => {
  await new Promise((r) => fake.listen(FAKE_PORT, r));
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: require('path').join(__dirname, '..'),
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, PORT, BREVO_API_KEY: 'test-key', BREVO_API_URL: `http://localhost:${FAKE_PORT}/v3/smtp/email`, PUBLIC_URL: BASE, EMAIL_FROM: 'noreply@test.invalid' },
  });
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/api/public-key'); break; } catch { await sleep(250); } }

    // 1. Registering returns NO ticket, only "check your email".
    const a = `asha${Date.now()}${MAIL}`;
    const r1 = await register('Asha', a);
    check(r1.status === 200 && Object.keys(r1.body).join() === 'ok', 'register response contains no ticket data');
    check(sent.length === 1 && sent[0].to[0].email === a && sent[0].key === 'test-key', 'ticket link was emailed to that address');
    const token = tokenFrom({ textContent: sent[0].textContent });

    // 1b. Agreeing to the privacy notice is required and is recorded.
    const consentRow = (await db.pool.query('SELECT consent_at, consent_version FROM tickets WHERE email = $1', [a])).rows[0];
    check(consentRow.consent_at !== null && consentRow.consent_version === '2026-12', 'time and version of the agreement are saved');
    const before = sent.length;
    const noConsent = await register('Nina', `nina${Date.now()}${MAIL}`, false);
    check(noConsent.status === 400 && sent.length === before, 'no tick on the privacy box: refused, no email sent');

    // 2. Only the emailed secret opens the ticket.
    const good = await ticket(token);
    const goodBody = await good.json();
    check(good.status === 200 && goodBody.qr.startsWith('data:image/png') && goodBody.code.startsWith('FEST1.'), 'emailed link shows the QR ticket');
    check((await ticket(null)).status === 404, 'no key: ticket refused');
    check((await ticket('x'.repeat(32))).status === 404, 'made-up key: ticket refused');
    check((await ticket(goodBody.ticketId)).status === 404, 'ticket id alone is not enough');

    // 3. Someone typing a victim's email gets nothing and cannot spam them.
    const r2 = await register('Impostor', a);
    check(r2.status === 200 && JSON.stringify(r2.body) === JSON.stringify(r1.body), 'same email again: identical answer, nothing revealed');
    check(sent.length === 1, 'same email again within a minute: no second email');

    // 4. After the wait, a resend reuses the same link (so an old link keeps working).
    await db.pool.query(`UPDATE tickets SET email_sent_at = now() - interval '2 minutes' WHERE email = $1`, [a]);
    await register('Asha', a);
    check(sent.length === 2 && tokenFrom({ textContent: sent[1].textContent }) === token, 'resend after a minute: same link');

    // 5. Provider outage: honest error, and an immediate retry works.
    const b = `ravi${Date.now()}${MAIL}`;
    failNext = true;
    const r3 = await register('Ravi', b);
    check(r3.status === 502 && !JSON.stringify(r3.body).includes('FEST1'), 'email provider down: error shown, no ticket leaked');
    const r4 = await register('Ravi', b);
    check(r4.status === 200 && sent.length === 3, 'retry right after a failure works');

    // 6. Names are escaped in the HTML email.
    const c = `evil${Date.now()}${MAIL}`;
    await register('<script>alert(1)</script>', c);
    const html = sent[sent.length - 1].htmlContent;
    check(!html.includes('<script>') && html.includes('&lt;script&gt;'), 'name is HTML-escaped inside the email');
  } finally {
    server.kill();
    fake.close();
    await db.pool.query(`DELETE FROM tickets WHERE email LIKE '%${MAIL}'`);
    await db.pool.end();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
