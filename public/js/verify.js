// Checks a ticket's signature in the browser, with no network. Needs nacl-fast.min.js loaded first.
window.FestVerify = (() => {
  const fromB64 = (s) => {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    s += '='.repeat((4 - (s.length % 4)) % 4);
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  };
  // Returns the ticket id when the signature is genuine, otherwise null.
  function verify(code, publicKeyB64) {
    try {
      const parts = String(code).trim().split('.');
      if (parts.length !== 3 || parts[0] !== 'FEST1') return null;
      const sig = fromB64(parts[2]);
      if (sig.length !== 64) return null;
      const ok = nacl.sign.detached.verify(new TextEncoder().encode(parts[1]), sig, fromB64(publicKeyB64));
      return ok ? parts[1] : null;
    } catch {
      return null;
    }
  }
  return { verify };
})();
