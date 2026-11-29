import { ProjectMemberStatus } from '@prisma/client';
import { PrismaProjectRepository } from './prisma-project.repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaProjectRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaProjectRepository(service) };
  };

  it('findUserProjects matches owned or actively-joined projects', async () => {
    const { prisma, repo } = setup();
    await repo.findUserProjects('u1', { skip: 1, take: 2 });
    expect(prisma.project.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { ownerId: 'u1' },
          { members: { some: { userId: 'u1', status: ProjectMemberStatus.ACTIVE } } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      skip: 1,
      take: 2,
    });
  });

  it('addMemberByEmail always creates a PENDING invite with normalized email', async () => {
    const { prisma, repo } = setup();
    prisma.projectMember.create.mockResolvedValue({ id: 'm1' });
    const res = await repo.addMemberByEmail('p1', '  Dev@Example.COM ', 'ignored-user');
    expect(prisma.projectMember.create).toHaveBeenCalledWith({
      data: {
        projectId: 'p1',
        email: 'dev@example.com',
        status: ProjectMemberStatus.PENDING,
        userId: null,
      },
    });
    expect(res).toEqual({ member: { id: 'm1' }, pending: true });
  });

  it('findPendingInvite / findMemberByProjectAndEmail normalize the email', async () => {
    const { prisma, repo } = setup();
    await repo.findPendingInvite('p1', ' A@B.com ');
    expect(prisma.projectMember.findFirst).toHaveBeenCalledWith({
      where: { projectId: 'p1', email: 'a@b.com', status: ProjectMemberStatus.PENDING },
    });
    await repo.findMemberByProjectAndEmail('p1', ' A@B.com ');
    expect(prisma.projectMember.findUnique).toHaveBeenCalledWith({
      where: { projectId_email: { projectId: 'p1', email: 'a@b.com' } },
    });
  });

  it('acceptInvite activates the pending invite then returns the member', async () => {
    const { prisma, repo } = setup();
    prisma.projectMember.findFirstOrThrow.mockResolvedValue({ id: 'm1' });
    await expect(repo.acceptInvite('p1', 'A@b.com', 'u1')).resolves.toEqual({ id: 'm1' });
    expect(prisma.projectMember.updateMany).toHaveBeenCalledWith({
      where: { projectId: 'p1', email: 'a@b.com', status: ProjectMemberStatus.PENDING },
      data: { userId: 'u1', status: ProjectMemberStatus.ACTIVE },
    });
    expect(prisma.projectMember.findFirstOrThrow).toHaveBeenCalledWith({
      where: { projectId: 'p1', email: 'a@b.com', userId: 'u1' },
    });
  });

  it('isOwner compares ownerId and is false for missing projects', async () => {
    const { prisma, repo } = setup();
    prisma.project.findUnique.mockResolvedValueOnce({ ownerId: 'u1' });
    await expect(repo.isOwner('p1', 'u1')).resolves.toBe(true);
    prisma.project.findUnique.mockResolvedValueOnce({ ownerId: 'x' });
    await expect(repo.isOwner('p1', 'u1')).resolves.toBe(false);
    prisma.project.findUnique.mockResolvedValueOnce(null);
    await expect(repo.isOwner('p1', 'u1')).resolves.toBe(false);
  });

  it('isMember requires an ACTIVE membership', async () => {
    const { prisma, repo } = setup();
    prisma.projectMember.findFirst.mockResolvedValueOnce({ id: 'm' });
    await expect(repo.isMember('p1', 'u1')).resolves.toBe(true);
    expect(prisma.projectMember.findFirst).toHaveBeenCalledWith({
      where: { projectId: 'p1', userId: 'u1', status: ProjectMemberStatus.ACTIVE },
    });
    prisma.projectMember.findFirst.mockResolvedValueOnce(null);
    await expect(repo.isMember('p1', 'u1')).resolves.toBe(false);
  });

  it('canAssignTasksToUser allows owners without checking membership', async () => {
    const { prisma, repo } = setup();
    prisma.project.findUnique.mockResolvedValue({ ownerId: 'u1' });
    await expect(repo.canAssignTasksToUser('p1', 'u1')).resolves.toBe(true);
    expect(prisma.projectMember.findFirst).not.toHaveBeenCalled();
  });

  it('canAssignTasksToUser falls back to active membership', async () => {
    const { prisma, repo } = setup();
    prisma.project.findUnique.mockResolvedValue({ ownerId: 'owner' });
    prisma.projectMember.findFirst.mockResolvedValue(null);
    await expect(repo.canAssignTasksToUser('p1', 'u1')).resolves.toBe(false);
    prisma.projectMember.findFirst.mockResolvedValue({ id: 'm' });
    await expect(repo.canAssignTasksToUser('p1', 'u1')).resolves.toBe(true);
  });

  describe('findPendingInvitationsByEmail', () => {
    it('attaches inviter names and skips the owner lookup when empty', async () => {
      const { prisma, repo } = setup();
      prisma.projectMember.findMany.mockResolvedValueOnce([]);
      await expect(repo.findPendingInvitationsByEmail('a@b.com')).resolves.toEqual([]);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('maps rows, de-duplicates owners and tolerates unknown owners', async () => {
      const { prisma, repo } = setup();
      prisma.projectMember.findMany.mockResolvedValue([
        { id: 'm1', email: 'a@b.com', project: { id: 'p1', name: 'One', ownerId: 'o1' } },
        { id: 'm2', email: 'a@b.com', project: { id: 'p2', name: 'Two', ownerId: 'o1' } },
        { id: 'm3', email: 'a@b.com', project: { id: 'p3', name: 'Three', ownerId: 'o2' } },
      ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'o1', name: 'Olive' }]);
      const result = await repo.findPendingInvitationsByEmail(' A@B.com ');
      expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['o1', 'o2'] } });
      expect(result).toEqual([
        { memberId: 'm1', projectId: 'p1', projectName: 'One', email: 'a@b.com', inviterName: 'Olive' },
        { memberId: 'm2', projectId: 'p2', projectName: 'Two', email: 'a@b.com', inviterName: 'Olive' },
        { memberId: 'm3', projectId: 'p3', projectName: 'Three', email: 'a@b.com', inviterName: null },
      ]);
    });
  });

  describe('acceptAllPendingInvitesForUser', () => {
    it('accepts new invites and drops duplicates for projects already joined', async () => {
      const { prisma, repo } = setup();
      prisma.projectMember.findMany.mockResolvedValue([{ projectId: 'p1' }, { projectId: 'p2' }]);
      jest.spyOn(repo, 'isMember').mockImplementation(async (projectId) => projectId === 'p1');
      const accept = jest.spyOn(repo, 'acceptInvite').mockResolvedValue({} as never);

      await expect(repo.acceptAllPendingInvitesForUser('u1', 'A@b.com')).resolves.toBe(1);
      expect(prisma.projectMember.deleteMany).toHaveBeenCalledWith({
        where: { projectId: 'p1', email: 'a@b.com', status: ProjectMemberStatus.PENDING },
      });
      expect(accept).toHaveBeenCalledTimes(1);
      expect(accept).toHaveBeenCalledWith('p2', 'a@b.com', 'u1');
    });
  });

  describe('GitHub repo lookups', () => {
    it('findProjectIdsWithGithubRepo returns ids', async () => {
      const { prisma, repo } = setup();
      prisma.project.findMany.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]);
      await expect(repo.findProjectIdsWithGithubRepo()).resolves.toEqual(['p1', 'p2']);
    });

    it('findProjectIdsByGithubRepoFullName rejects names without a slash', async () => {
      const { prisma, repo } = setup();
      await expect(repo.findProjectIdsByGithubRepoFullName('noslash')).resolves.toEqual([]);
      expect(prisma.project.findMany).not.toHaveBeenCalled();
    });

    it('matches case-insensitively and ignores unparseable URLs', async () => {
      const { prisma, repo } = setup();
      prisma.project.findMany.mockResolvedValue([
        { id: 'p1', githubRepoUrl: 'https://github.com/Acme/Widgets' },
        { id: 'p2', githubRepoUrl: 'https://github.com/acme/other' },
        { id: 'p3', githubRepoUrl: 'not a url' },
        { id: 'p4', githubRepoUrl: null },
      ]);
      await expect(repo.findProjectIdsByGithubRepoFullName(' ACME/widgets ')).resolves.toEqual(['p1']);
    });
  });
});
