import { PrismaNotificationRepository } from './prisma-notification.repository';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('PrismaNotificationRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaNotificationRepository(service) };
  };

  it('create maps null metadata to undefined', async () => {
    const { prisma, repo } = setup();
    await repo.create({ userId: 'u', type: 'T', title: 'a', body: 'b', metadata: null } as never);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: { userId: 'u', type: 'T', title: 'a', body: 'b', metadata: undefined },
    });
  });

  it('findMany scopes to user only when no other filters', async () => {
    const { prisma, repo } = setup();
    await repo.findMany({ userId: 'u' } as never, { skip: 1, take: 2 });
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where: { userId: 'u' },
      orderBy: { createdAt: 'desc' },
      skip: 1,
      take: 2,
    });
  });

  it('builds unread, type, date range and metadata filters', async () => {
    const { prisma, repo } = setup();
    const fromDate = new Date('2026-01-01');
    const toDate = new Date('2026-02-01');
    prisma.notification.count.mockResolvedValue(5);
    await expect(
      repo.count({
        userId: 'u',
        unreadOnly: true,
        type: 'T',
        fromDate,
        toDate,
        projectId: 'p',
        taskId: 't',
      } as never),
    ).resolves.toBe(5);
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: {
        userId: 'u',
        readAt: null,
        type: 'T',
        createdAt: { gte: fromDate, lte: toDate },
        AND: [
          { metadata: { path: ['projectId'], equals: 'p' } },
          { metadata: { path: ['taskId'], equals: 't' } },
        ],
      },
    });
  });

  it('supports an open-ended date range', async () => {
    const { prisma, repo } = setup();
    const fromDate = new Date('2026-01-01');
    await repo.count({ userId: 'u', fromDate } as never);
    expect(prisma.notification.count.mock.calls[0][0].where.createdAt).toEqual({ gte: fromDate });
  });

  it('markAsRead / delete return whether a row was affected and are scoped to the user', async () => {
    const { prisma, repo } = setup();
    prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(repo.markAsRead('n', 'u')).resolves.toBe(true);
    expect(prisma.notification.updateMany.mock.calls[0][0].where).toEqual({ id: 'n', userId: 'u' });
    prisma.notification.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(repo.markAsRead('n', 'other')).resolves.toBe(false);

    prisma.notification.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(repo.delete('n', 'u')).resolves.toBe(false);
    expect(prisma.notification.deleteMany).toHaveBeenCalledWith({ where: { id: 'n', userId: 'u' } });
  });

  it('markAllAsRead only touches unread rows and returns the count', async () => {
    const { prisma, repo } = setup();
    prisma.notification.updateMany.mockResolvedValue({ count: 4 });
    await expect(repo.markAllAsRead('u')).resolves.toBe(4);
    expect(prisma.notification.updateMany.mock.calls[0][0].where).toEqual({ userId: 'u', readAt: null });
  });
});
