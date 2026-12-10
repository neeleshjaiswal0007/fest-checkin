// Run with the server already running:  npm start   (then in another terminal)  npm test
// Creates throwaway tickets straight in the database, then hits the real HTTP API.
require('dotenv').config();
const crypto = require('crypto');
const db = require('../src/db');
const tickets = require('../src/tickets');

const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
const STAFF = process.env.STAFF_CODE;
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failures++; };

const post = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-staff-code': STAFF }, body: JSON.stringify(body) }).then((r) => r.json());

async function makeTicket(tag) {
  const id = crypto.randomUUID();
  await db.pool.query('INSERT INTO tickets (id, name, email) VALUES ($1, $2, $3)', [id, `Test ${tag}`, `${id}@test.invalid`]);
  return { id, code: tickets.makeCode(id) };
}

(async () => {
  if (!STAFF) throw new Error('Set STAFF_CODE in .env first (the same value the server uses).');
  await db.init();
  const made = [];
  try {
    // 1. Two gates scan the same 30 tickets at the same moment: each gets in exactly once.
    const batch = await Promise.all(Array.from({ length: 30 }, (_, i) => makeTicket('race' + i)));
    made.push(...batch);
    const results = await Promise.all(batch.flatMap((t) => [
      post('/api/checkin', { code: t.code, gate: 'Gate A', scanId: crypto.randomUUID() }),
      post('/api/checkin', { code: t.code, gate: 'Gate B', scanId: crypto.randomUUID() }),
    ]));
    const perTicket = batch.map((_, i) => [results[i * 2], results[i * 2 + 1]]);
    check(perTicket.every(([a, b]) => a.ok !== b.ok), '30 tickets x 2 simultaneous scans: exactly one green each');
    check(results.filter((r) => r.ok).length === 30, 'total green results = 30');
    check(results.filter((r) => r.reason === 'ALREADY_USED').length === 30, 'total red "already used" results = 30');

    // 2. Made-up and tampered codes are rejected.
    const t = await makeTicket('forge'); made.push(t);
    const sig = t.code.split('.')[2];
    const forged = [
      `FEST1.${t.id}.${Buffer.alloc(64, 1).toString('base64url')}`,
      `FEST1.${crypto.randomUUID()}.${sig}`,
      t.id,
      'hello',
    ];
    for (const code of forged) check((await post('/api/checkin', { code, gate: 'Gate A' })).reason === 'INVALID', `rejects forged code: ${code.slice(0, 28)}...`);
    check((await post('/api/checkin', { code: t.code, gate: 'Gate A' })).ok === true, 'real ticket still works after forgery attempts');

    // 3. Retrying the same scan (lost response) does not double count.
    const r = await makeTicket('retry'); made.push(r);
    const scanId = crypto.randomUUID();
    const first = await post('/api/checkin', { code: r.code, gate: 'Gate A', scanId });
    const again = await post('/api/checkin', { code: r.code, gate: 'Gate A', scanId });
    check(first.ok && again.ok, 'retry with the same scanId gives the same answer');

    // 4. Offline sync: the earliest scan wins, the later one is flagged as a duplicate.
    const o = await makeTicket('offline'); made.push(o);
    const early = new Date(Date.now() - 60000).toISOString();
    const late = new Date(Date.now() - 30000).toISOString();
    const a = await post('/api/sync', { scans: [{ scanId: crypto.randomUUID(), code: o.code, gate: 'Gate A', scannedAt: late }] });
    const b = await post('/api/sync', { scans: [{ scanId: crypto.randomUUID(), code: o.code, gate: 'Gate B', scannedAt: early }] });
    const row = (await db.pool.query('SELECT gate FROM tickets WHERE id = $1', [o.id])).rows[0];
    const dupes = (await db.pool.query(`SELECT count(*)::int n FROM scans WHERE ticket_id = $1 AND result = 'DUPLICATE'`, [o.id])).rows[0].n;
    check(a.results[0].ok && b.results[0].ok, 'both offline scans accepted at sync');
    check(row.gate === 'Gate B' && dupes === 1, 'earliest offline scan wins, the other is flagged duplicate');

    // 5. Staff-only routes need the code.
    const noAuth = await fetch(BASE + '/api/stats');
    check(noAuth.status === 401, 'stats refuses requests without the staff code');
  } finally {
    const ids = made.map((m) => m.id);
    await db.pool.query('DELETE FROM scans WHERE ticket_id = ANY($1)', [ids]);
    await db.pool.query('DELETE FROM tickets WHERE id = ANY($1)', [ids]);
    await db.pool.end();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
