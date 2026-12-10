# Fest Check-in

QR tickets for a college fest. Students register and get a signed QR ticket. Volunteers scan with a phone camera and see a big green YES or red NO. A ticket enters only once, even when two gates scan it in the same second, and the scanner keeps working when the network drops.

**Stack:** Node.js + Express, PostgreSQL, plain HTML/CSS/JavaScript, Ed25519 signatures (tweetnacl), `html5-qrcode`, Service Worker + IndexedDB.

## Run it on your computer

```bash
docker compose up -d          # starts Postgres (or point DATABASE_URL at any Postgres)
cp .env.example .env          # then edit STAFF_CODE
npm install
npm start                     # http://localhost:3000
```

| Page | Who | URL |
|---|---|---|
| Register and get a ticket | Students | `/` |
| Ticket with QR | Students | `/ticket.html?id=...` |
| Gate scanner | Volunteers (staff code) | `/scanner.html` |
| Live count and CSV export | Organisers (staff code) | `/dashboard.html` |

## Use it on real phones (HTTPS is required)

Phone cameras only work on HTTPS pages. Pick one:

- **Quick test:** run `npx cloudflared tunnel --url http://localhost:3000` (or `ngrok http 3000`) and open the `https://...` link it prints on your phones.
- **Real event:** deploy to Render, Railway or Fly with a free Postgres from Neon or Supabase. Set these environment variables: `DATABASE_URL`, `STAFF_CODE`, `SIGNING_SECRET_KEY` (run `npm run keygen`), `PGSSL=true`, `TRUST_PROXY=1`.

**Keep the same `SIGNING_SECRET_KEY` for the whole event.** Changing it makes every issued ticket invalid.

**Before gates open:** on each scanner phone, open `/scanner.html` while online, log in, and tap Start camera once. That caches the page and the public key so the phone works offline.

## Tests

With the server running, in a second terminal:

```bash
npm test
```

It checks that 30 tickets scanned by two gates at the same instant each get in exactly once, that forged codes fail, that retries don't double count, and that offline scans reconcile (earliest scan wins).

## Check it with real phones ("done when")

1. **Two phones, same 30 tickets:** open the scanner on two phones as Gate A and Gate B, scan the same tickets at the same time. Each ticket should show green on one phone and red on the other. The dashboard count goes up by 30.
2. **Flight mode:** turn on flight mode, scan a new ticket. It shows green with "saved offline" and a "waiting to sync" badge. Turn flight mode off. The badge clears and the dashboard count rises.
3. **Hand-made QR:** make a QR from any text (for example `FEST1.hello.abc`). It shows red "Fake or damaged ticket".

## How it works

- **Signed tickets.** The QR holds `FEST1.<ticket id>.<signature>`. The server signs with a private key. Scanners get only the public key, so they verify offline but cannot create tickets. (HMAC would put the secret inside every scanner page.)
- **Enter only once.** One SQL statement (`UPDATE ... WHERE checked_in_at IS NULL`) in `src/db.js`. Postgres locks the row, so only one of two simultaneous scans changes it.
- **Offline.** The scanner verifies the signature locally, checks the used-ticket list it downloaded earlier, admits the person and queues the scan in IndexedDB. It syncs every 10 seconds when online. The server keeps the earliest scan and flags later ones as duplicates.
- **Retries are safe.** Every scan carries a unique `scanId`. If a response is lost and the scan is retried, the server returns the first result.
- **Cameras.** The camera starts from a button tap (iOS needs a tap), and denied permission shows steps for iPhone Safari and Android Chrome.

## Known limit of offline mode

An offline gate cannot see other gates' scans. If someone copies a ticket and uses it at two different gates during an outage, both gates admit them. The dashboard shows the duplicate afterwards. To rule it out, assign each ticket one gate.

## Files

```
src/server.js     routes, staff auth, CSV export
src/db.js         the atomic check-in logic
src/tickets.js    signing and verifying codes
db/schema.sql     tables (applied automatically on start)
public/           register, ticket, scanner, dashboard pages
public/sw.js      offline cache for the scanner
test/             race, forgery, retry and sync tests
```
