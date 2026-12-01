import * as crypto from 'crypto';

export type OAuthStatePurpose = 'github' | 'jira';

export type OAuthStatePayload = {
  userId: string;
  purpose: OAuthStatePurpose;
  nonce: string;
  /** Expiry as epoch milliseconds. */
  exp: number;
};

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function mac(secret: string, body: string): Buffer {
  return crypto.createHmac('sha256', secret).update(body).digest();
}

function assertSecret(secret: string | undefined): asserts secret is string {
  if (!secret) {
    throw new Error('OAuth state signing secret is not configured');
  }
}

/** Creates `<base64url(payload)>.<base64url(hmac-sha256)>` bound to a user and purpose. */
export function signOAuthState(
  secret: string | undefined,
  input: { userId: string; purpose: OAuthStatePurpose },
  options: { now?: number; ttlMs?: number } = {},
): string {
  assertSecret(secret);
  const now = options.now ?? Date.now();
  const payload: OAuthStatePayload = {
    userId: input.userId,
    purpose: input.purpose,
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: now + (options.ttlMs ?? OAUTH_STATE_TTL_MS),
  };
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `${body}.${b64url(mac(secret, body))}`;
}

/**
 * Verifies signature (constant time), purpose and expiry.
 * Returns the payload, or null for any malformed/tampered/expired/wrong-purpose state.
 */
export function verifyOAuthState(
  secret: string | undefined,
  state: string | undefined,
  expectedPurpose: OAuthStatePurpose,
  now: number = Date.now(),
): OAuthStatePayload | null {
  assertSecret(secret);
  if (typeof state !== 'string' || state.length === 0 || state.length > 2048) return null;

  const parts = state.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, sig] = parts;

  const provided = Buffer.from(sig, 'base64url');
  const expected = mac(secret, body);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return null;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Partial<OAuthStatePayload>;
  if (
    typeof p.userId !== 'string' ||
    !p.userId ||
    typeof p.nonce !== 'string' ||
    typeof p.exp !== 'number' ||
    p.purpose !== expectedPurpose
  ) {
    return null;
  }
  if (p.exp <= now) return null;
  return p as OAuthStatePayload;
}
