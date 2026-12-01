import { signOAuthState, verifyOAuthState, OAUTH_STATE_TTL_MS } from './oauth-state.util';

const SECRET = 'unit-test-secret-1234567890';

describe('oauth-state util', () => {
  it('round-trips a valid state', () => {
    const now = 1_000_000;
    const state = signOAuthState(SECRET, { userId: 'u1', purpose: 'github' }, { now });
    const p = verifyOAuthState(SECRET, state, 'github', now + 1000);
    expect(p).toMatchObject({ userId: 'u1', purpose: 'github', exp: now + OAUTH_STATE_TTL_MS });
    expect(p?.nonce).toHaveLength(32);
  });

  it('produces unique nonces', () => {
    const a = signOAuthState(SECRET, { userId: 'u', purpose: 'jira' });
    const b = signOAuthState(SECRET, { userId: 'u', purpose: 'jira' });
    expect(a).not.toBe(b);
  });

  it('rejects wrong purpose', () => {
    const state = signOAuthState(SECRET, { userId: 'u1', purpose: 'github' });
    expect(verifyOAuthState(SECRET, state, 'jira')).toBeNull();
  });

  it('rejects expired state (boundary inclusive)', () => {
    const now = 5000;
    const state = signOAuthState(SECRET, { userId: 'u1', purpose: 'jira' }, { now, ttlMs: 100 });
    expect(verifyOAuthState(SECRET, state, 'jira', now + 99)).not.toBeNull();
    expect(verifyOAuthState(SECRET, state, 'jira', now + 100)).toBeNull();
    expect(verifyOAuthState(SECRET, state, 'jira', now + 10_000)).toBeNull();
  });

  it('rejects a payload tampered with (userId swap) while keeping the signature', () => {
    const state = signOAuthState(SECRET, { userId: 'victim', purpose: 'github' });
    const [body, sig] = state.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    payload.userId = 'attacker';
    const forged = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
    expect(verifyOAuthState(SECRET, forged, 'github')).toBeNull();
  });

  it('rejects a tampered signature and a different secret', () => {
    const state = signOAuthState(SECRET, { userId: 'u', purpose: 'github' });
    const [body, sig] = state.split('.');
    const flipped = `${body}.${sig.slice(0, -2)}${sig.endsWith('AA') ? 'BB' : 'AA'}`;
    expect(verifyOAuthState(SECRET, flipped, 'github')).toBeNull();
    expect(verifyOAuthState('another-secret', state, 'github')).toBeNull();
  });

  it('rejects raw user ids and malformed input', () => {
    for (const bad of [
      undefined,
      '',
      'user-1',
      '.',
      'a.',
      '.b',
      'a.b.c',
      'x'.repeat(5000),
      '!!!.???',
    ]) {
      expect(verifyOAuthState(SECRET, bad as string, 'github')).toBeNull();
    }
  });

  it('rejects correctly signed but structurally invalid payloads', () => {
    const crypto = require('crypto') as typeof import('crypto');
    const forge = (payload: unknown) => {
      const body = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)).toString('base64url');
      const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
      return `${body}.${sig}`;
    };
    const exp = Date.now() + 100_000;
    expect(verifyOAuthState(SECRET, forge('not json{'), 'github')).toBeNull();
    expect(verifyOAuthState(SECRET, forge('null'), 'github')).toBeNull();
    expect(verifyOAuthState(SECRET, forge({ userId: '', purpose: 'github', nonce: 'n', exp }), 'github')).toBeNull();
    expect(verifyOAuthState(SECRET, forge({ userId: 'u', purpose: 'github', exp }), 'github')).toBeNull();
    expect(verifyOAuthState(SECRET, forge({ userId: 'u', purpose: 'github', nonce: 'n', exp: 'x' }), 'github')).toBeNull();
    expect(verifyOAuthState(SECRET, forge({ userId: 'u', purpose: 'github', nonce: 'n', exp }), 'github')).not.toBeNull();
  });

  it('fails closed without a secret', () => {
    expect(() => signOAuthState(undefined, { userId: 'u', purpose: 'github' })).toThrow(/secret/);
    expect(() => verifyOAuthState('', 'a.b', 'github')).toThrow(/secret/);
  });
});
