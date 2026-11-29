import { PrismaJiraRepository } from './prisma-jira.repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaJiraRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaJiraRepository(service) };
  };
  const expiresAt = new Date('2026-01-01');

  it('findAccountByUserId', async () => {
    const { prisma, repo } = setup();
    await repo.findAccountByUserId('u1');
    expect(prisma.jiraAccount.findUnique).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('updateTokens writes the token fields', async () => {
    const { prisma, repo } = setup();
    await repo.updateTokens('u1', 'a', 'r', expiresAt);
    expect(prisma.jiraAccount.update).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      data: { accessToken: 'a', refreshToken: 'r', expiresAt },
    });
  });

  it('upsertAccount maps null optionals to undefined in create and update', async () => {
    const { prisma, repo } = setup();
    await repo.upsertAccount('u1', {
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt,
      cloudId: 'c',
      siteUrl: null,
      accountId: 'acc',
    } as never);
    const arg = prisma.jiraAccount.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ userId: 'u1' });
    expect(arg.create).toMatchObject({ userId: 'u1', cloudId: 'c', accountId: 'acc' });
    expect(arg.create.siteUrl).toBeUndefined();
    expect(arg.update.siteUrl).toBeUndefined();
    expect(arg.update.userId).toBeUndefined();
  });

  it('deleteByUserId uses deleteMany (no throw when missing)', async () => {
    const { prisma, repo } = setup();
    await expect(repo.deleteByUserId('u1')).resolves.toBeUndefined();
    expect(prisma.jiraAccount.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });
});
