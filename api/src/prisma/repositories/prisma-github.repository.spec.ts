import { PrismaGithubRepository } from './prisma-github.repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaGithubRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaGithubRepository(service) };
  };

  it('findAccountByUserId and deleteAccountByUserId', async () => {
    const { prisma, repo } = setup();
    await repo.findAccountByUserId('u1');
    expect(prisma.githubAccount.findUnique).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    await repo.deleteAccountByUserId('u1');
    expect(prisma.githubAccount.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('upsertAccount keeps existing optional values on update (undefined) ', async () => {
    const { prisma, repo } = setup();
    await repo.upsertAccount('u1', { accessToken: 'a', refreshToken: null, username: null } as never);
    const arg = prisma.githubAccount.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ userId: 'u1' });
    expect(arg.update).toEqual({
      accessToken: 'a',
      refreshToken: undefined,
      username: undefined,
      avatarUrl: undefined,
    });
    expect(arg.create).toMatchObject({ userId: 'u1', accessToken: 'a' });
  });

  it('upsertPullRequests runs one upsert per PR in a single transaction', async () => {
    const { prisma, repo } = setup();
    const d = new Date();
    const pr = (githubId: number) => ({
      githubId,
      title: 't',
      author: 'a',
      state: 'open',
      draft: false,
      url: 'u',
      prCreatedAt: d,
      prUpdatedAt: d,
    });
    prisma.pullRequest.upsert.mockImplementation((a: unknown) => a);
    await repo.upsertPullRequests('p1', [pr(1), pr(2)] as never);
    expect(prisma.pullRequest.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const ops = prisma.$transaction.mock.calls[0][0];
    expect(ops).toHaveLength(2);
    expect(ops[0].where).toEqual({ githubId: 1 });
    expect(ops[0].create.projectId).toBe('p1');
    expect(ops[0].create.reviewRequestedAt).toBeNull();
    expect(ops[0].update.projectId).toBeUndefined();
  });

  it('pull request queries order by last update and paginate', async () => {
    const { prisma, repo } = setup();
    await repo.findPullRequestsByProjectId('p1', { skip: 1, take: 2 });
    expect(prisma.pullRequest.findMany).toHaveBeenCalledWith({
      where: { projectId: 'p1' },
      orderBy: { prUpdatedAt: 'desc' },
      skip: 1,
      take: 2,
    });
    prisma.pullRequest.count.mockResolvedValue(9);
    await expect(repo.countPullRequestsByProjectId('p1')).resolves.toBe(9);
  });

  it('replaceBlockersForPullRequest deletes old blockers then creates new ones', async () => {
    const { prisma, repo } = setup();
    await repo.replaceBlockersForPullRequest('pr1', 'p1', [
      { type: 'STALE', message: 'm' },
    ] as never);
    expect(prisma.blocker.deleteMany).toHaveBeenCalledWith({ where: { pullRequestId: 'pr1' } });
    expect(prisma.blocker.createMany).toHaveBeenCalledWith({
      data: [{ pullRequestId: 'pr1', projectId: 'p1', type: 'STALE', message: 'm' }],
    });
  });

  it('replaceBlockersForPullRequest skips createMany when list is empty', async () => {
    const { prisma, repo } = setup();
    await repo.replaceBlockersForPullRequest('pr1', 'p1', []);
    expect(prisma.blocker.deleteMany).toHaveBeenCalled();
    expect(prisma.blocker.createMany).not.toHaveBeenCalled();
  });

  it('blocker queries include the pull request', async () => {
    const { prisma, repo } = setup();
    await repo.findBlockersByProjectId('p1');
    expect(prisma.blocker.findMany).toHaveBeenCalledWith({
      where: { projectId: 'p1' },
      include: { pullRequest: true },
      orderBy: { createdAt: 'desc' },
      skip: undefined,
      take: undefined,
    });
    prisma.blocker.count.mockResolvedValue(1);
    await expect(repo.countBlockersByProjectId('p1')).resolves.toBe(1);
  });
});
