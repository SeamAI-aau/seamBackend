import { decrypt, encrypt } from './encryption.util';

describe('encryption util', () => {
  const secret = 'test-secret';

  it('round-trips plaintext', () => {
    expect(decrypt(encrypt('hello world', secret), secret)).toBe('hello world');
  });

  it('round-trips unicode and empty strings', () => {
    expect(decrypt(encrypt('héllo · 你好', secret), secret)).toBe('héllo · 你好');
    expect(decrypt(encrypt('', secret), secret)).toBe('');
  });

  it('produces iv:ciphertext hex format with random IV', () => {
    const a = encrypt('same', secret);
    const b = encrypt('same', secret);
    expect(a).toMatch(/^[0-9a-f]{32}:[0-9a-f]+$/);
    expect(a).not.toBe(b);
  });

  it('fails to decrypt with the wrong secret', () => {
    const token = encrypt('payload', secret);
    let result: string | undefined;
    try {
      result = decrypt(token, 'wrong-secret');
    } catch {
      result = undefined;
    }
    expect(result).not.toBe('payload');
  });
});
