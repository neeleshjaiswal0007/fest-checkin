const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
});

async function init() {
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
}

/**
 * Record one scan and decide: ENTERED, DUPLICATE or NOT_FOUND.
 *
 * "Enter only once" lives in ONE atomic UPDATE. Postgres locks the row, so if two
 * gates scan the same ticket at the same instant the second UPDATE waits, re-checks
 * the WHERE clause, sees the ticket is taken, and changes nothing.
 *
 * reconcile=true is used for scans that were made offline and synced later: the
 * EARLIEST real scan wins, and any later scan that got in meanwhile is marked DUPLICATE.
 */
async function recordScan({ scanId, ticketId, gate, scannedAt, reconcile }) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');

    const ticket = await c.query('SELECT 1 FROM tickets WHERE id = $1', [ticketId]);
    if (!ticket.rowCount) {
      await c.query('ROLLBACK');
      return { result: 'NOT_FOUND' };
    }

    let result;
    const seen = await c.query('SELECT result FROM scans WHERE scan_id = $1', [scanId]);
    if (seen.rowCount) {
      result = seen.rows[0].result; // a retry of a scan we already processed
    } else {
      const won = await c.query(
        `UPDATE tickets SET checked_in_at = $3, gate = $2
          WHERE id = $1 AND (checked_in_at IS NULL OR ($4 AND checked_in_at > $3))
          RETURNING id`,
        [ticketId, gate, scannedAt, reconcile]
      );
      result = won.rowCount ? 'ENTERED' : 'DUPLICATE';
      if (won.rowCount) {
        await c.query(`UPDATE scans SET result = 'DUPLICATE' WHERE ticket_id = $1 AND result = 'ENTERED'`, [ticketId]);
      }
      await c.query(
        `INSERT INTO scans (scan_id, ticket_id, gate, scanned_at, offline, result)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [scanId, ticketId, gate, scannedAt, reconcile, result]
      );
    }

    const info = await c.query('SELECT name, checked_in_at, gate FROM tickets WHERE id = $1', [ticketId]);
    await c.query('COMMIT');
    const t = info.rows[0];
    return { result, name: t.name, firstEntryAt: t.checked_in_at, firstGate: t.gate };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

module.exports = { pool, init, recordScan };
