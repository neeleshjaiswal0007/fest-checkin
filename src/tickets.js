// Ticket signing. The QR holds:  FEST1.<ticketId>.<Ed25519 signature>
// The server keeps the private key. Scanners only get the PUBLIC key, so they can
// verify tickets offline but can never create one.
const fs = require('fs');
const path = require('path');
const nacl = require('tweetnacl');

const KEY_FILE = path.join(__dirname, '..', '.keys.json');
const PREFIX = 'FEST1';

function loadKeyPair() {
  let secret = process.env.SIGNING_SECRET_KEY || '';
  if (!secret && fs.existsSync(KEY_FILE)) secret = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')).secret;
  if (!secret) {
    secret = Buffer.from(nacl.sign.keyPair().secretKey).toString('base64');
    try {
      fs.writeFileSync(KEY_FILE, JSON.stringify({ secret }), { mode: 0o600 });
      console.log('Created a new signing key in .keys.json');
    } catch {
      console.warn('WARNING: could not save a key. Tickets break on restart. Set SIGNING_SECRET_KEY.');
    }
  }
  return nacl.sign.keyPair.fromSecretKey(new Uint8Array(Buffer.from(secret, 'base64')));
}

const keys = loadKeyPair();
const PUBLIC_KEY = Buffer.from(keys.publicKey).toString('base64');

function makeCode(ticketId) {
  const sig = nacl.sign.detached(Buffer.from(ticketId), keys.secretKey);
  return `${PREFIX}.${ticketId}.${Buffer.from(sig).toString('base64url')}`;
}

// Returns the ticket id if the signature is genuine, otherwise null.
function parseCode(code) {
  if (typeof code !== 'string' || code.length > 200) return null;
  const parts = code.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  const sig = Buffer.from(parts[2], 'base64url');
  if (sig.length !== 64) return null;
  return nacl.sign.detached.verify(Buffer.from(parts[1]), sig, keys.publicKey) ? parts[1] : null;
}

module.exports = { makeCode, parseCode, PUBLIC_KEY };
