import { timingSafeSecretEqual } from './timing-safe-secret.util';

describe('timingSafeSecretEqual', () => {
  it('returns true for identical secrets', () => {
    expect(timingSafeSecretEqual('s3cret', 's3cret')).toBe(true);
  });

  it('returns false for different secrets of same length', () => {
    expect(timingSafeSecretEqual('s3cret', 's3creT')).toBe(false);
  });

  it('returns false for different lengths', () => {
    expect(timingSafeSecretEqual('short', 'longer-secret')).toBe(false);
  });

  it.each([
    [undefined, 'x'],
    ['x', undefined],
    ['', 'x'],
    ['x', ''],
    [undefined, undefined],
  ])('returns false when a value is missing (%p, %p)', (a, b) => {
    expect(timingSafeSecretEqual(a, b)).toBe(false);
  });
});
