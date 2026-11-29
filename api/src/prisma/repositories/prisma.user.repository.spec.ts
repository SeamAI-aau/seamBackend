import { Role } from '@prisma/client';
import { PrismaUserRepository } from './prisma.user.repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaUserRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaUserRepository(service) };
  };

  it('findById looks up by id', async () => {
    const { prisma, repo } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    await expect(repo.findById('u1')).resolves.toEqual({ id: 'u1' });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'u1' } });
  });

  it('findByEmail is case-insensitive', async () => {
    const { prisma, repo } = setup();
    await repo.findByEmail('A@b.com');
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'A@b.com', mode: 'insensitive' } },
    });
  });

  it('findDevelopers filters by role and paginates', async () => {
    const { prisma, repo } = setup();
    await repo.findDevelopers({ skip: 5, take: 10 });
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { role: Role.DEVELOPER },
      skip: 5,
      take: 10,
    });
  });

  it('countDevelopers counts developers', async () => {
    const { prisma, repo } = setup();
    prisma.user.count.mockResolvedValue(3);
    await expect(repo.countDevelopers()).resolves.toBe(3);
    expect(prisma.user.count).toHaveBeenCalledWith({ where: { role: Role.DEVELOPER } });
  });

  it('findProjectMembers matches owners or members', async () => {
    const { prisma, repo } = setup();
    await repo.findProjectMembers('p1');
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { ownedProjects: { some: { id: 'p1' } } },
          { projectMembers: { some: { projectId: 'p1' } } },
        ],
      },
      skip: undefined,
      take: undefined,
    });
  });

  it('countProjectMembers uses the same filter', async () => {
    const { prisma, repo } = setup();
    prisma.user.count.mockResolvedValue(2);
    await expect(repo.countProjectMembers('p1')).resolves.toBe(2);
    expect(prisma.user.count.mock.calls[0][0].where.OR).toHaveLength(2);
  });
});
