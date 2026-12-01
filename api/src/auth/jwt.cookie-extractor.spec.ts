import { cookieTokenExtractor } from './jwt.cookie-extractor';

describe('cookieTokenExtractor', () => {
  it('returns token from cookie', () => {
    expect(cookieTokenExtractor({ cookies: { accessToken: 'abc' } } as never)).toBe('abc');
  });
  it.each([undefined, {}, { accessToken: '' }, { accessToken: 5 }])('null for %p', (cookies) => {
    expect(cookieTokenExtractor({ cookies } as never)).toBeNull();
  });
  it('null when req missing', () => {
    expect(cookieTokenExtractor(undefined as never)).toBeNull();
  });
});
