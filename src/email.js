// Sends the ticket link by email through Brevo's HTTPS API.
// (Render's free plan blocks normal SMTP ports, so we use the API over HTTPS.)
const API_URL = process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email';

const enabled = () => Boolean(process.env.BREVO_API_KEY);

function checkConfig() {
  if (!enabled()) return;
  for (const name of ['EMAIL_FROM', 'PUBLIC_URL']) {
    if (!process.env[name]) throw new Error(`${name} must be set when BREVO_API_KEY is set.`);
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendTicketEmail({ to, name, token }) {
  // PUBLIC_URL is fixed in settings on purpose: never build the link from the request's Host header.
  const link = `${process.env.PUBLIC_URL.replace(/\/+$/, '')}/ticket.html?k=${encodeURIComponent(token)}`;
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: process.env.EMAIL_FROM_NAME || 'Fest Check-in', email: process.env.EMAIL_FROM },
      to: [{ email: to, name }],
      subject: 'Your fest ticket',
      textContent: `Hi ${name},\n\nOpen your ticket here and show the QR code at the gate:\n${link}\n\nIf you did not register, ignore this email.`,
      htmlContent:
        `<p>Hi ${esc(name)},</p>` +
        `<p><a href="${esc(link)}">Open your ticket</a> and show the QR code at the gate.</p>` +
        `<p>If the link does not open, copy this address into your browser:<br>${esc(link)}</p>` +
        `<p>If you did not register, ignore this email.</p>`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Email provider returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

module.exports = { enabled, checkConfig, sendTicketEmail };
