import { Role } from '@prisma/client';
import { ActivityLogService } from './activity-log.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('ActivityLogService', () => {
  const sm = { userId: 'sm', role: Role.SCRUM_MASTER } as never;
  const dev = { userId: 'dev', role: Role.DEVELOPER } as never;

  const setup = () => {
    const repo = {
      create: jest.fn().mockResolvedValue({ id: '1', createdAt: new Date() }),
      findMany: jest.fn().mockResolvedValue([{ id: 'a' }]),
      count: jest.fn().mockResolvedValue(120),
    };
    const { prisma, service } = createMockPrisma();
    return { repo, prisma, svc: new ActivityLogService(repo as never, service) };
  };
  const projectRow = (ownerId: string, members: unknown[] = []) => ({ ownerId, members });

  it('log delegates to the repository', async () => {
    const { repo, svc } = setup();
    await svc.log({ action: 'x' });
    expect(repo.create).toHaveBeenCalledWith({ action: 'x' });
  });

  describe('getProjectActivity', () => {
    it('404 when project missing', async () => {
      const { prisma, svc } = setup();
      prisma.project.findUnique.mockResolvedValue(null);
      await expect(svc.getProjectActivity('p', sm, {})).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    });

    it('403 for non-members', async () => {
      const { prisma, svc } = setup();
      prisma.project.findUnique.mockResolvedValue(projectRow('owner'));
      await expect(svc.getProjectActivity('p', sm, {})).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('paginates, caps limit at 100 and parses dates for scrum masters', async () => {
      const { prisma, repo, svc } = setup();
      prisma.project.findUnique.mockResolvedValue(projectRow('sm'));
      const res = await svc.getProjectActivity('p', sm, {
        page: 2,
        limit: 500,
        fromDate: '2026-01-01',
        action: 'a',
      });
      expect(repo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'p', userId: undefined, action: 'a', fromDate: new Date('2026-01-01') }),
        { skip: 100, take: 100 },
      );
      expect(res).toMatchObject({ total: 120, page: 2, limit: 100, totalPages: 2 });
    });

    it('scopes developers to their own activity', async () => {
      const { prisma, repo, svc } = setup();
      prisma.project.findUnique.mockResolvedValue(projectRow('owner', [{ userId: 'dev' }]));
      await svc.getProjectActivity('p', dev, {});
      expect(repo.findMany.mock.calls[0][0].userId).toBe('dev');
      await expect(svc.getProjectActivity('p', dev, { userId: 'other' })).rejects.toMatchObject({
        errorCode: 'FORBIDDEN',
      });
    });

    it('totalPages is at least 1 when empty', async () => {
      const { prisma, repo, svc } = setup();
      prisma.project.findUnique.mockResolvedValue(projectRow('sm'));
      repo.count.mockResolvedValue(0);
      expect((await svc.getProjectActivity('p', sm, {})).totalPages).toBe(1);
    });
  });

  describe('getMyActivity', () => {
    it('rejects filtering another user', async () => {
      const { svc } = setup();
      await expect(svc.getMyActivity(dev, { userId: 'other' })).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('forces userId to the caller and checks project access when projectId given', async () => {
      const { prisma, repo, svc } = setup();
      await svc.getMyActivity(dev, {});
      expect(repo.findMany.mock.calls[0][0].userId).toBe('dev');
      expect(prisma.project.findUnique).not.toHaveBeenCalled();

      prisma.project.findUnique.mockResolvedValue(projectRow('owner'));
      await expect(svc.getMyActivity(dev, { projectId: 'p' })).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
  });
});
