import * as nodemailer from 'nodemailer';
import { MailService } from './mail.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

describe('MailService', () => {
  const sendMail = jest.fn();
  const fetchMock = jest.fn();
  const origFetch = global.fetch;

  const setup = (config: Record<string, unknown> = {}) => {
    const cfg = { get: jest.fn((k: string) => config[k]) };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const svc = new MailService(cfg as never, logger as never);
    return { svc, logger };
  };
  const smtp = { SMTP_HOST: ' smtp.x ', SMTP_USER: 'user@x', SMTP_PASS: '"app pass"' };
  const opts = { to: 't@x', subject: 'S', text: 'a<b>&\nline2', replyTo: 'r@x' };

  beforeEach(() => {
    jest.clearAllMocks();
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    global.fetch = fetchMock as never;
  });
  afterAll(() => {
    global.fetch = origFetch;
  });

  describe('constructor / isConfigured', () => {
    it('is not configured without SMTP or Brevo', () => {
      const s = setup();
      expect(s.svc.isConfigured()).toBe(false);
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
      expect(s.logger.warn).toHaveBeenCalled();
    });
    it('does not configure SMTP with partial credentials', () => {
      setup({ SMTP_HOST: 'h', SMTP_USER: 'u' });
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
    });
    it('configures SMTP with defaults and normalized secret', () => {
      const s = setup(smtp);
      expect(s.svc.isConfigured()).toBe(true);
      expect(nodemailer.createTransport).toHaveBeenCalledWith({
        host: 'smtp.x',
        port: 587,
        secure: false,
        auth: { user: 'user@x', pass: 'app pass' },
        connectionTimeout: 7000,
        greetingTimeout: 7000,
        socketTimeout: 10000,
      });
    });
    it("normalizes single-quoted and plain secrets", () => {
      setup({ ...smtp, SMTP_PASS: " 'pw' " });
      expect((nodemailer.createTransport as jest.Mock).mock.calls[0][0].auth.pass).toBe('pw');
      setup({ ...smtp, SMTP_PASS: 'plain' });
      expect((nodemailer.createTransport as jest.Mock).mock.calls[1][0].auth.pass).toBe('plain');
    });
    it('secure for SMTP_SECURE string, boolean, or port 465; custom port/timeout', () => {
      setup({ ...smtp, SMTP_SECURE: 'true', SMTP_PORT: '2525', SMTP_TIMEOUT_MS: '1000' });
      let call = (nodemailer.createTransport as jest.Mock).mock.calls[0][0];
      expect(call).toMatchObject({ secure: true, port: 2525, connectionTimeout: 1000, socketTimeout: 4000 });
      setup({ ...smtp, SMTP_SECURE: true });
      call = (nodemailer.createTransport as jest.Mock).mock.calls[1][0];
      expect(call.secure).toBe(true);
      setup({ ...smtp, SMTP_PORT: '465' });
      call = (nodemailer.createTransport as jest.Mock).mock.calls[2][0];
      expect(call.secure).toBe(true);
    });
    it('configured with Brevo only', () => {
      expect(setup({ MAIL_HTTP_API_KEY: ' key ' }).svc.isConfigured()).toBe(true);
    });
  });

  describe('send via SMTP', () => {
    it('sends with default from and generated, escaped html', async () => {
      sendMail.mockResolvedValue({});
      const s = setup(smtp);
      expect(await s.svc.send(opts)).toBe(true);
      expect(sendMail).toHaveBeenCalledWith({
        from: '"Seam" <user@x>',
        to: 't@x',
        subject: 'S',
        text: 'a<b>&\nline2',
        html: 'a&lt;b&gt;&amp;<br>line2',
        replyTo: 'r@x',
      });
    });
    it('uses provided html, MAIL_FROM and APP_NAME', async () => {
      sendMail.mockResolvedValue({});
      const s = setup({ ...smtp, MAIL_FROM: 'from@x', APP_NAME: 'App' });
      await s.svc.send({ ...opts, html: '<p>x</p>' });
      expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: '"App" <from@x>', html: '<p>x</p>' }));
    });
    it('falls back to noreply sender when nothing configured', async () => {
      const s = setup({ MAIL_HTTP_API_KEY: 'k' });
      fetchMock.mockResolvedValue({ ok: true });
      await s.svc.send(opts);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).sender).toEqual({ name: 'Seam AI', email: 'noreply@seam.local' });
    });
  });

  describe('Brevo fallback', () => {
    const cfg = { ...smtp, MAIL_HTTP_API_KEY: 'k', MAIL_FROM: 'f@x', APP_NAME: 'App' };
    it('falls back when SMTP fails and succeeds', async () => {
      sendMail.mockRejectedValue(new Error('timeout'));
      fetchMock.mockResolvedValue({ ok: true });
      const s = setup(cfg);
      expect(await s.svc.send(opts)).toBe(true);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(init.headers['api-key']).toBe('k');
      expect(JSON.parse(init.body)).toMatchObject({
        sender: { name: 'App', email: 'f@x' },
        to: [{ email: 't@x' }],
        subject: 'S',
      });
    });
    it('returns false when Brevo responds with error', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 400, text: jest.fn().mockResolvedValue('bad') });
      const s = setup({ MAIL_HTTP_API_KEY: 'k' });
      expect(await s.svc.send(opts)).toBe(false);
      expect(s.logger.error).toHaveBeenCalledWith(expect.objectContaining({ status: 400, body: 'bad' }), expect.any(String));
    });
    it('returns false when Brevo fetch throws', async () => {
      fetchMock.mockRejectedValue(new Error('net'));
      const s = setup({ MAIL_HTTP_API_KEY: 'k' });
      expect(await s.svc.send(opts)).toBe(false);
    });
  });

  it('returns false when SMTP fails and no fallback', async () => {
    sendMail.mockRejectedValue(new Error('x'));
    const s = setup(smtp);
    expect(await s.svc.send(opts)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('returns false and never sends when nothing configured', async () => {
    const s = setup();
    expect(await s.svc.send(opts)).toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
