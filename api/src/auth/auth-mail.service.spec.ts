import { AuthMailService } from './auth-mail.service';

describe('AuthMailService', () => {
  const setup = (config: Record<string, string | undefined> = {}) => {
    const mail = { send: jest.fn().mockResolvedValue(true) };
    const cfg = { get: jest.fn((k: string) => config[k]) };
    return { svc: new AuthMailService(mail as never, cfg as never), mail };
  };

  describe('base urls', () => {
    it('prefers APP_URL, then FRONTEND_URL, then default; strips trailing slashes', () => {
      expect(setup({ APP_URL: 'https://a.com//', FRONTEND_URL: 'https://f.com' }).svc.getFrontendBaseUrl()).toBe(
        'https://a.com',
      );
      expect(setup({ FRONTEND_URL: 'https://f.com/' }).svc.getFrontendBaseUrl()).toBe('https://f.com');
      expect(setup().svc.getFrontendBaseUrl()).toBe('http://localhost:8080');
    });
    it('api url uses API_URL or localhost with PORT', () => {
      expect(setup({ API_URL: 'https://api.x.com/' }).svc.getApiBaseUrl()).toBe('https://api.x.com');
      expect(setup({ PORT: '4000' }).svc.getApiBaseUrl()).toBe('http://localhost:4000');
      expect(setup({ API_URL: '  ' }).svc.getApiBaseUrl()).toBe('http://localhost:3000');
    });
  });

  describe('sendEmailVerificationCode', () => {
    it('sends with name greeting and app name', async () => {
      const s = setup({ APP_NAME: 'Seam' });
      expect(await s.svc.sendEmailVerificationCode('a@b.com', ' Ann ', '123456')).toBe(true);
      const arg = s.mail.send.mock.calls[0][0];
      expect(arg.to).toBe('a@b.com');
      expect(arg.subject).toBe('Seam: Your verification code is 123456');
      expect(arg.text).toContain('Hi Ann,');
      expect(arg.text).toContain('123456');
      expect(arg.html).toContain('123456');
      expect(arg.html).toContain('http://localhost:8080/images/logo_landscape.png');
    });
    it('HTML-escapes the code in the html body', async () => {
      const s = setup({ APP_NAME: 'Seam' });
      await s.svc.sendEmailVerificationCode('a@b.com', 'Ann', '<img src=x onerror=1>');
      const arg = s.mail.send.mock.calls[0][0];
      expect(arg.html).not.toContain('<img src=x onerror=1>');
      expect(arg.html).toContain('&lt;img src=x onerror=1&gt;');
    });
    it('uses plain greeting and default app name without name', async () => {
      const s = setup();
      await s.svc.sendEmailVerificationCode('a@b.com', '  ', '1');
      const arg = s.mail.send.mock.calls[0][0];
      expect(arg.subject).toContain('Seam AI');
      expect(arg.text.startsWith('Hi,')).toBe(true);
    });
  });

  describe('sendPasswordReset', () => {
    it('includes encoded reset url', async () => {
      const s = setup({ APP_URL: 'https://app.com' });
      await s.svc.sendPasswordReset('a@b.com', 'Ann', 'tok/en+1');
      const arg = s.mail.send.mock.calls[0][0];
      expect(arg.text).toContain('https://app.com/reset-password?token=tok%2Fen%2B1');
      expect(arg.subject).toBe('Seam AI: Reset your password');
      expect(arg.html).toContain('Reset password');
    });
    it('handles missing name', async () => {
      const s = setup();
      await s.svc.sendPasswordReset('a@b.com', undefined as never, 't');
      expect(s.mail.send.mock.calls[0][0].text.startsWith('Hi,')).toBe(true);
    });
  });
});
