import { NotificationService } from './notification.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('NotificationService', () => {
  const flush = () => new Promise((r) => setImmediate(r));

  const setup = (config: Record<string, string> = {}) => {
    const repo = {
      create: jest.fn().mockResolvedValue({ id: 'n1' }),
      findMany: jest.fn().mockResolvedValue([{ id: 'n1' }]),
      count: jest.fn().mockResolvedValue(3),
      markAsRead: jest.fn(),
      markAllAsRead: jest.fn(),
      delete: jest.fn(),
    };
    const mail = { send: jest.fn().mockResolvedValue(true), isConfigured: jest.fn().mockReturnValue(true) };
    const realtime = { emitToUser: jest.fn() };
    const configService = { get: jest.fn((k: string) => config[k]) };
    const { prisma, service } = createMockPrisma();
    const svc = new NotificationService(
      repo as never,
      mail as never,
      service,
      configService as never,
      realtime as never,
    );
    return { svc, repo, mail, realtime, prisma };
  };

  describe('notify', () => {
    it('creates, emits realtime events, and skips email for non-email types', async () => {
      const s = setup();
      const res = await s.svc.notify({ userId: 'u1', type: 'task_assigned', title: 'T' });
      expect(res).toEqual({ id: 'n1', emailSent: false });
      expect(s.repo.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', type: 'task_assigned' }));
      expect(s.realtime.emitToUser).toHaveBeenCalledWith('u1', 'notification.created', { id: 'n1' });
      await flush();
      expect(s.realtime.emitToUser).toHaveBeenCalledWith('u1', 'notification.unreadCount', { count: 3 });
      expect(s.mail.send).not.toHaveBeenCalled();
    });

    it('emails for email-enabled types using the user name and type-specific subject', async () => {
      const s = setup({ APP_NAME: 'Seam' });
      s.prisma.user.findUnique.mockResolvedValue({ email: 'a@b.com', name: 'Ann' });
      const res = await s.svc.notify({ userId: 'u1', type: 'blocker_detected', title: 'Blocked', body: 'details' });
      expect(res.emailSent).toBe(true);
      expect(s.mail.send).toHaveBeenCalledWith({
        to: 'a@b.com',
        subject: 'Seam: Blocker detected',
        text: 'Hi Ann,\n\nBlocked\n\ndetails\n\n— Seam',
      });
    });

    it('sendEmail override forces/prevents email and uses the default template', async () => {
      const s = setup();
      s.prisma.user.findUnique.mockResolvedValue({ email: 'a@b.com', name: null });
      await s.svc.notify({ userId: 'u1', type: 'custom', title: 'Hello', sendEmail: true });
      expect(s.mail.send).toHaveBeenCalledWith({
        to: 'a@b.com',
        subject: 'Seam: Hello',
        text: 'Hi,\n\nHello\n\n— Seam',
      });
      s.mail.send.mockClear();
      await s.svc.notify({ userId: 'u1', type: 'invitation_sent', title: 'x', sendEmail: false });
      expect(s.mail.send).not.toHaveBeenCalled();
    });

    it('does not email users without an address', async () => {
      const s = setup();
      s.prisma.user.findUnique.mockResolvedValue(null);
      const res = await s.svc.notify({ userId: 'u1', type: 'invitation_sent', title: 'x' });
      expect(res.emailSent).toBe(false);
      expect(s.mail.send).not.toHaveBeenCalled();
    });

    it('survives realtime unread-count failures', async () => {
      const s = setup();
      s.repo.count.mockRejectedValue(new Error('db'));
      await expect(s.svc.notify({ userId: 'u1', type: 'x', title: 't' })).resolves.toBeDefined();
      await flush();
    });
  });

  describe('notifyEmailOnly', () => {
    it('sends plain text without an action', async () => {
      const s = setup();
      await s.svc.notifyEmailOnly({ to: 'x@y.com', type: 'invitation_sent', title: 'Join', body: 'b' });
      const arg = s.mail.send.mock.calls[0][0];
      expect(arg.to).toBe('x@y.com');
      expect(arg.subject).toBe('Seam: Project invitation');
      expect(arg.html).toBeUndefined();
      expect(arg.text).not.toContain('http');
    });

    it('adds branded HTML and appends the action URL when an action is given', async () => {
      const s = setup({ APP_URL: 'https://app.test///' });
      await s.svc.notifyEmailOnly({
        to: 'x@y.com',
        type: 'invitation_sent',
        title: 'Join',
        actionUrl: 'https://app.test/accept',
        actionLabel: 'Accept',
      });
      const arg = s.mail.send.mock.calls[0][0];
      expect(arg.html).toContain('https://app.test/accept');
      expect(arg.html).toContain('https://app.test/images/logo_landscape.png');
      expect(arg.text.endsWith('\n\nhttps://app.test/accept')).toBe(true);
    });
  });

  it('isEmailConfigured delegates to mail', () => {
    expect(setup().svc.isEmailConfigured()).toBe(true);
  });

  describe('getForUser', () => {
    it('applies pagination (limit capped at 100) and parses dates', async () => {
      const s = setup();
      s.repo.count.mockResolvedValue(250);
      const res = await s.svc.getForUser('u1', { page: 2, limit: 1000, unreadOnly: true, fromDate: '2026-01-01' });
      expect(s.repo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'u1', unreadOnly: true, fromDate: new Date('2026-01-01') }),
        { skip: 100, take: 100 },
      );
      expect(res).toEqual({ items: [{ id: 'n1' }], total: 250, page: 2, limit: 100, totalPages: 3 });
    });
  });

  describe('mutations', () => {
    it('markAsRead only emits unread count when a row changed', async () => {
      const s = setup();
      s.repo.markAsRead.mockResolvedValueOnce(false);
      await expect(s.svc.markAsRead('n', 'u')).resolves.toBe(false);
      await flush();
      expect(s.realtime.emitToUser).not.toHaveBeenCalled();
      s.repo.markAsRead.mockResolvedValueOnce(true);
      await expect(s.svc.markAsRead('n', 'u')).resolves.toBe(true);
      await flush();
      expect(s.realtime.emitToUser).toHaveBeenCalledWith('u', 'notification.unreadCount', { count: 3 });
    });

    it('deleteForUser 404s when nothing was deleted', async () => {
      const s = setup();
      s.repo.delete.mockResolvedValueOnce(false);
      await expect(s.svc.deleteForUser('n', 'u')).rejects.toMatchObject({ errorCode: 'NOT_FOUND' });
      s.repo.delete.mockResolvedValueOnce(true);
      await expect(s.svc.deleteForUser('n', 'u')).resolves.toEqual({ success: true });
    });

    it('markAllAsRead returns the count and emits only when > 0', async () => {
      const s = setup();
      s.repo.markAllAsRead.mockResolvedValueOnce(0);
      await expect(s.svc.markAllAsRead('u')).resolves.toEqual({ count: 0 });
      await flush();
      expect(s.realtime.emitToUser).not.toHaveBeenCalled();
      s.repo.markAllAsRead.mockResolvedValueOnce(2);
      await expect(s.svc.markAllAsRead('u')).resolves.toEqual({ count: 2 });
      await flush();
      expect(s.realtime.emitToUser).toHaveBeenCalled();
    });
  });

  it('getUnreadCount counts unread with filters', async () => {
    const s = setup();
    await expect(s.svc.getUnreadCount('u', { type: 't', toDate: '2026-02-01' })).resolves.toBe(3);
    expect(s.repo.count).toHaveBeenCalledWith({
      userId: 'u',
      unreadOnly: true,
      type: 't',
      projectId: undefined,
      taskId: undefined,
      fromDate: undefined,
      toDate: new Date('2026-02-01'),
    });
  });
});
