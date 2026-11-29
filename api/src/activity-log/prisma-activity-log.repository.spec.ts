import { PrismaActivityLogRepository } from './prisma-activity-log.repository';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('PrismaActivityLogRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaActivityLogRepository(service) };
  };

  it('create maps null optionals to undefined and selects id/createdAt', async () => {
    const { prisma, repo } = setup();
    prisma.activityLog.create.mockResolvedValue({ id: '1', createdAt: new Date() });
    await repo.create({ action: 'A', projectId: null, userId: 'u', metadata: null } as never);
    expect(prisma.activityLog.create).toHaveBeenCalledWith({
      data: {
        projectId: undefined,
        userId: 'u',
        action: 'A',
        entityType: undefined,
        entityId: undefined,
        metadata: undefined,
      },
      select: { id: true, createdAt: true },
    });
  });

  it('findMany applies filters, ordering, pagination and relations', async () => {
    const { prisma, repo } = setup();
    const fromDate = new Date('2026-01-01');
    await repo.findMany(
      { projectId: 'p', userId: 'u', action: 'A', entityType: 'E', entityId: 'e', fromDate } as never,
      { skip: 0, take: 10 },
    );
    const arg = prisma.activityLog.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({
      projectId: 'p',
      userId: 'u',
      action: 'A',
      entityType: 'E',
      entityId: 'e',
      createdAt: { gte: fromDate },
    });
    expect(arg).toMatchObject({ orderBy: { createdAt: 'desc' }, skip: 0, take: 10 });
    expect(arg.include.user.select).toEqual({ id: true, name: true, email: true });
  });

  it('count with no filters uses an empty where', async () => {
    const { prisma, repo } = setup();
    prisma.activityLog.count.mockResolvedValue(2);
    await expect(repo.count({} as never)).resolves.toBe(2);
    expect(prisma.activityLog.count).toHaveBeenCalledWith({ where: {} });
  });
});
