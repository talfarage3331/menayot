/**
 * Web Push from a Cloudflare Worker, using Web Crypto only.
 *
 * The usual Node library cannot run here, so this implements the two things a
 * push needs directly:
 *
 *  - the VAPID JWT that tells the push service who is asking (RFC 8292), and
 *  - the aes128gcm payload encryption that keeps the message from the push
 *    service itself (RFC 8291).
 *
 * Hand-written crypto deserves suspicion, so it is verified by decryption
 * rather than by reading: `/v1/debug/encrypt` returns a body that a test
 * decrypts with the subscription's private key and compares to the plaintext.
 */

export type PushSubscription = {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** How long a VAPID token stays valid. The spec caps this at 24 hours. */
const JWT_TTL_SECONDS = 12 * 60 * 60

/** Record size. One record is always enough for a notification this small. */
const RECORD_SIZE = 4096

export async function sendPush(
  subscription: PushSubscription,
  payload: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  ttlSeconds = 3600,
): Promise<Response> {
  const endpoint = new URL(subscription.endpoint)

  const [token, body] = await Promise.all([
    vapidToken(endpoint.origin, vapid),
    encryptPayload(payload, subscription.keys.p256dh, subscription.keys.auth),
  ])

  return fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      authorization: `vapid t=${token}, k=${vapid.publicKey}`,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(ttlSeconds),
      urgency: 'high',
    },
    body,
  })
}

/* ------------------------------------------------------------------ VAPID */

export async function vapidToken(
  audience: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
): Promise<string> {
  const header = { typ: 'JWT', alg: 'ES256' }
  const claims = {
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + JWT_TTL_SECONDS,
    sub: vapid.subject,
  }

  const signingInput = `${b64url(utf8(JSON.stringify(header)))}.${b64url(
    utf8(JSON.stringify(claims)),
  )}`

  const key = await importVapidPrivateKey(vapid.privateKey, vapid.publicKey)
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    utf8(signingInput),
  )

  return `${signingInput}.${b64url(new Uint8Array(signature))}`
}

/**
 * The private key ships as a bare 32-byte scalar, which Web Crypto will not
 * take on its own — it wants a JWK. The matching x and y come out of the
 * uncompressed public key, which is `0x04 || x || y`.
 */
async function importVapidPrivateKey(
  privateKey: string,
  publicKey: string,
): Promise<CryptoKey> {
  const pub = fromB64url(publicKey)
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error('VAPID public key is not an uncompressed P-256 point')
  }

  return crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      d: privateKey,
      x: b64url(pub.slice(1, 33)),
      y: b64url(pub.slice(33, 65)),
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
}

/* ------------------------------------------------------------- encryption */

/**
 * RFC 8291. The result is the complete request body:
 * salt(16) | record size(4) | key id length(1) | ephemeral public key(65) | ciphertext
 */
export async function encryptPayload(
  payload: string,
  p256dh: string,
  auth: string,
): Promise<Uint8Array> {
  const uaPublic = fromB64url(p256dh)
  const authSecret = fromB64url(auth)
  const salt = crypto.getRandomValues(new Uint8Array(16))

  // An ephemeral key pair per message, as the spec requires.
  // The Workers type definitions widen both of these results; at runtime an
  // ECDH generateKey is always a pair and a raw export always a buffer.
  const ephemeral = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair
  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey('raw', ephemeral.publicKey)) as ArrayBuffer,
  )

  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      // Web Crypto names this member `public`; the Workers type definitions
      // spell it `$public` because `public` is a reserved word for them. The
      // runtime takes the standard name, which is what was proved working.
      { name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      ephemeral.privateKey,
      256,
    ),
  )

  // First HKDF: mix the shared secret with the subscription's auth secret.
  const keyInfo = concat(
    utf8('WebPush: info\0'),
    uaPublic,
    asPublic,
  )
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32)

  // Second HKDF: the content key and nonce, both bound to this message's salt.
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12)

  // 0x02 marks this as the last record. There is only ever one.
  const plaintext = concat(utf8(payload), new Uint8Array([0x02]))

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt'])
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, plaintext),
  )

  const recordSize = new Uint8Array(4)
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE)

  return concat(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, ciphertext)
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  bytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    bytes * 8,
  )
  return new Uint8Array(bits)
}

/* ------------------------------------------------------------------ bytes */

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export function b64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '='))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}
