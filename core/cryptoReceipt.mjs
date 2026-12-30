/**
 * Signs and verifies audit receipts with WebCrypto: SHA-256 and ECDSA P-256.
 * It works in a browser page, a Web Worker and Node.js 20 or newer.
 *
 * Each receipt gets a new key pair, and the private key is dropped after signing. So a valid
 * signature shows that the receipt was not changed after it was signed. It does not prove
 * who signed it, because nothing ties the public key to a person or an office.
 */

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Canonical deterministic JSON serialization (recursively sorted keys). */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return bytesToHex(digest);
}

/**
 * Makes a new ECDSA P-256 key pair, signs the canonical payload, checks the signature, and
 * checks that a changed signature is rejected.
 */
export async function signAndVerifyAuditReceipt(payload) {
  const subtle = globalThis.crypto.subtle;
  const kp = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );

  const canonical = canonicalJson(payload);
  const payloadBytes = new TextEncoder().encode(canonical);
  const receiptSha256 = await sha256Hex(canonical);

  const sigBuf = await subtle.sign(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    kp.privateKey,
    payloadBytes,
  );
  const verified = await subtle.verify(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    kp.publicKey,
    sigBuf,
    payloadBytes,
  );

  // Change one byte of the signature. The check must then fail.
  const tampered = new Uint8Array(sigBuf.slice(0));
  tampered[0] ^= 0xff;
  const tamperRejected = !(await subtle.verify(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    kp.publicKey,
    tampered,
    payloadBytes,
  ));

  const pubJwk = await subtle.exportKey('jwk', kp.publicKey);
  const sigB64 = bytesToBase64(sigBuf);

  return {
    algorithm: 'ECDSA-P256-SHA256',
    receiptSha256,
    signatureBase64: sigB64,
    publicKeyJwk: { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y },
    verified,
    tamperRejected,
    canonicalPayload: canonical,
  };
}

export async function verifyExternalReceipt(receipt) {
  if (
    !receipt ||
    typeof receipt.canonicalPayload !== 'string' ||
    typeof receipt.receiptSha256 !== 'string' ||
    typeof receipt.signatureBase64 !== 'string' ||
    !receipt.publicKeyJwk
  ) {
    return false;
  }
  const expectedSha = await sha256Hex(receipt.canonicalPayload);
  if (expectedSha !== receipt.receiptSha256) {
    return false;
  }
  const subtle = globalThis.crypto.subtle;
  const pubKey = await subtle.importKey(
    'jwk',
    receipt.publicKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const payloadBytes = new TextEncoder().encode(receipt.canonicalPayload);
  const sigBytes = base64ToBytes(receipt.signatureBase64);
  return subtle.verify(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    pubKey,
    sigBytes,
    payloadBytes,
  );
}
