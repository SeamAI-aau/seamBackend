import { Role } from '@prisma/client';
import { DeveloperActivityService } from './developer-activity.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('DeveloperActivityService', () => {
  const sm = { userId: 'sm', role: Role.SCRUM_MASTER } as never;
  const dev = { userId: 'dev', role: Role.DEVELOPER } as never;

  const setup = () => {
    const repo = {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      getChartData: jest.fn().mockResolvedValue([]),
    };
    const { prisma, service } = createMockPrisma();
    prisma.project.findUnique.mockResolvedValue({ ownerId: 'sm', members: [] });
    return { repo, prisma, svc: new DeveloperActivityService(repo as never, service) };
  };

  describe('getActivityFeed', () => {
    it('404 / 403 access checks', async () => {
      const { prisma, svc } = setup();
      prisma.project.findUnique.mockResolvedValueOnce(null);
      await expect(svc.getActivityFeed('p', sm, {})).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
      prisma.project.findUnique.mockResolvedValueOnce({ ownerId: 'x', members: [] });
      await expect(svc.getActivityFeed('p', sm, {})).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('returns paginated items for a scrum master viewing the team', async () => {
      const { repo, svc } = setup();
      repo.count.mockResolvedValue(51);
      repo.findMany.mockResolvedValue([{ id: 'a' }]);
      const res = await svc.getActivityFeed('p', sm, { page: 3, limit: 20, source: 'GITHUB' });
      expect(repo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'p', userId: undefined, source: 'GITHUB' }),
        { skip: 40, take: 20 },
      );
      expect(res).toEqual({ items: [{ id: 'a' }], total: 51, page: 3, limit: 20, totalPages: 3 });
    });

    it('rejects a scoped user who is neither owner nor active member (400)', async () => {
      const { prisma, svc } = setup();
      prisma.projectMember.findFirst.mockResolvedValue(null);
      await expect(svc.getActivityFeed('p', sm, { userId: 'stranger' })).rejects.toMatchObject({
        errorCode: 'VALIDATION_ERROR',
      });
    });

    it('accepts the owner or an active member as scoped user', async () => {
      const { prisma, repo, svc } = setup();
      await svc.getActivityFeed('p', sm, { userId: 'sm' });
      expect(prisma.projectMember.findFirst).not.toHaveBeenCalled();
      prisma.projectMember.findFirst.mockResolvedValue({ userId: 'm' });
      await svc.getActivityFeed('p', sm, { userId: 'm' });
      expect(repo.findMany.mock.calls[1][0].userId).toBe('m');
    });
  });

  describe('getChartData', () => {
    it('defaults to the last 30 days grouped by day', async () => {
      const { repo, svc } = setup();
      await svc.getChartData('p', sm, {});
      const [projectId, from, to, groupBy, userId] = repo.getChartData.mock.calls[0];
      expect(projectId).toBe('p');
      expect(groupBy).toBe('day');
      expect(userId).toBeUndefined();
      expect(to.getTime() - from.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    });

    it('honors explicit range, grouping and developer scoping', async () => {
      const { prisma, repo, svc } = setup();
      prisma.project.findUnique.mockResolvedValue({ ownerId: 'o', members: [{ userId: 'dev' }] });
      prisma.projectMember.findFirst.mockResolvedValue({ userId: 'dev' });
      await svc.getChartData('p', dev, { fromDate: '2026-01-01', toDate: '2026-01-31', groupBy: 'week' });
      expect(repo.getChartData).toHaveBeenCalledWith(
        'p',
        new Date('2026-01-01'),
        new Date('2026-01-31'),
        'week',
        'dev',
      );
    });
  });
});
