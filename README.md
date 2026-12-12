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

## Email verification (stops fake tickets)

Registration does not show the ticket. It emails a private link to the address entered, so a made-up or someone else's email gets the person nothing. The ticket page opens only with the secret in that link.

Render's free plan blocks normal SMTP, so the app sends mail through Brevo's HTTPS API (free: 300 emails a day, no credit card).

1. Create a free account at brevo.com and add your own email as a **sender**. Brevo emails you a link to confirm it.
2. In Brevo open **SMTP & API** and create an **API key**.
3. Add these environment variables (in `.env` locally, or in Render's Environment page):

```
BREVO_API_KEY=your-api-key
EMAIL_FROM=the-sender-email-you-verified-in-brevo
PUBLIC_URL=https://your-site.onrender.com
```

If `BREVO_API_KEY` is missing the app runs in testing mode (tickets shown immediately, no verification) and prints a warning. Check the Spam folder when testing, and test with Gmail, Outlook and a college address before the event.

What this does not stop: one person using several real email addresses. For that, the organiser must check names against a list.

## Privacy notice and student data

- `public/privacy.html` is the notice shown to students. Before sharing the registration link, open it in VS Code and replace the four `[[...]]` placeholders (press `Ctrl + H`): organiser name, fest name, contact email and the number of days after which you delete data. The server prints a warning at start-up while any `[[` is left.
- The registration form needs a tick on "I have read the privacy notice". The time and the notice version are saved with each ticket (`consent_at`, `consent_version`). If you change the notice in a way people should agree to again, change `PRIVACY_VERSION` in `src/server.js`.
- To delete one person's data (a request by email), run this in the Neon SQL Editor, with their email in place of the example:

```sql
DELETE FROM scans WHERE ticket_id IN (SELECT id FROM tickets WHERE email = 'name@example.com');
DELETE FROM tickets WHERE email = 'name@example.com';
```

- After the event, within the number of days promised in the notice, delete everything: `DELETE FROM scans; DELETE FROM tickets;`. Download the attendee list first if you need it.
- This notice is a practical draft, not legal advice. India's DPDP rules were notified in November 2025 and the main duties apply fully from 13 May 2027, so check the final wording with someone qualified before using the system as a paid service.

## Tests

With the server running, in a second terminal:

```bash
npm test
npm run test:email   # starts its own server and a fake email provider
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
src/email.js      sends the ticket link through Brevo
db/schema.sql     tables (applied automatically on start)
public/           register, ticket, scanner, dashboard pages
public/sw.js      offline cache for the scanner
test/             race, forgery, retry and sync tests
```
