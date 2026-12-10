// Prints a signing key to paste into your hosting provider's environment variables.
const nacl = require('tweetnacl');
console.log('SIGNING_SECRET_KEY=' + Buffer.from(nacl.sign.keyPair().secretKey).toString('base64'));
