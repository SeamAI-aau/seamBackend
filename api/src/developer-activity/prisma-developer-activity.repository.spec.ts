import { PrismaDeveloperActivityRepository } from './prisma-developer-activity.repository';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('PrismaDeveloperActivityRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaDeveloperActivityRepository(service) };
  };

  describe('upsert', () => {
    it('is a no-op without externalId', async () => {
      const { prisma, repo } = setup();
      await repo.upsert({ projectId: 'p', source: 's', type: 't', occurredAt: new Date() } as never);
      expect(prisma.developerActivity.upsert).not.toHaveBeenCalled();
    });

    it('upserts on source+externalId and only updates title/metadata', async () => {
      const { prisma, repo } = setup();
      const occurredAt = new Date();
      await repo.upsert({
        projectId: 'p',
        source: 'github',
        type: 'commit',
        externalId: 'x1',
        title: 'T',
        occurredAt,
      } as never);
      const arg = prisma.developerActivity.upsert.mock.calls[0][0];
      expect(arg.where).toEqual({ source_externalId: { source: 'github', externalId: 'x1' } });
      expect(arg.create).toMatchObject({ projectId: 'p', occurredAt, title: 'T' });
      expect(arg.update).toEqual({ title: 'T', metadata: undefined });
    });
  });

  it('findMany and count build the same where clause', async () => {
    const { prisma, repo } = setup();
    const fromDate = new Date('2026-01-01');
    const toDate = new Date('2026-02-01');
    const filters = { projectId: 'p', userId: 'u', source: 's', type: 't', fromDate, toDate };
    const expected = {
      projectId: 'p',
      userId: 'u',
      source: 's',
      type: 't',
      occurredAt: { gte: fromDate, lte: toDate },
    };
    await repo.findMany(filters as never, { skip: 1, take: 2 });
    expect(prisma.developerActivity.findMany.mock.calls[0][0]).toMatchObject({
      where: expected,
      orderBy: { occurredAt: 'desc' },
      skip: 1,
      take: 2,
    });
    prisma.developerActivity.count.mockResolvedValue(3);
    await expect(repo.count(filters as never)).resolves.toBe(3);
    expect(prisma.developerActivity.count).toHaveBeenCalledWith({ where: expected });
  });

  describe('getChartData', () => {
    const from = new Date('2026-05-01T00:00:00Z');
    const to = new Date('2026-05-31T00:00:00Z');

    it('buckets by day, sums commit_count metadata and sorts by date', async () => {
      const { prisma, repo } = setup();
      prisma.developerActivity.findMany.mockResolvedValue([
        { type: 'pr_opened', occurredAt: new Date('2026-05-03T10:00:00Z'), metadata: null },
        { type: 'commit_count', occurredAt: new Date('2026-05-02T10:00:00Z'), metadata: { count: 4 } },
        { type: 'commit_count', occurredAt: new Date('2026-05-02T12:00:00Z'), metadata: { count: 2 } },
        { type: 'commit_count', occurredAt: new Date('2026-05-03T09:00:00Z'), metadata: null },
        { type: 'pr_opened', occurredAt: new Date('2026-05-03T11:00:00Z'), metadata: null },
      ]);
      const result = await repo.getChartData('p', from, to, 'day');
      expect(result).toEqual([
        { date: '2026-05-02', count: 6, byType: { commit: 6 } },
        { date: '2026-05-03', count: 2, byType: { pr_opened: 2, commit: 0 } },
      ]);
    });

    it('buckets by week starting on the week start day', async () => {
      const { prisma, repo } = setup();
      prisma.developerActivity.findMany.mockResolvedValue([
        { type: 'pr_opened', occurredAt: new Date('2026-05-06T12:00:00Z'), metadata: null },
        { type: 'pr_opened', occurredAt: new Date('2026-05-08T12:00:00Z'), metadata: null },
      ]);
      const result = await repo.getChartData('p', from, to, 'week');
      expect(result).toHaveLength(1);
      expect(result[0].count).toBe(2);
      expect(new Date(result[0].date).getUTCDay()).toBeLessThanOrEqual(6);
    });

    it('scopes the query by project, range and optional user', async () => {
      const { prisma, repo } = setup();
      prisma.developerActivity.findMany.mockResolvedValue([]);
      await expect(repo.getChartData('p', from, to, 'day', 'u1')).resolves.toEqual([]);
      expect(prisma.developerActivity.findMany.mock.calls[0][0].where).toEqual({
        projectId: 'p',
        occurredAt: { gte: from, lte: to },
        userId: 'u1',
      });
    });
  });
});
