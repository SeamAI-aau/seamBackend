import { PrismaMeetingRepository } from './prisma-meeting.repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaMeetingRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaMeetingRepository(service) };
  };

  it('create passes data through', async () => {
    const { prisma, repo } = setup();
    const data = { title: 't', audioUrl: 'u', projectId: 'p', createdById: 'c' };
    await repo.create(data);
    expect(prisma.meeting.create).toHaveBeenCalledWith({ data });
  });

  it('findByProject orders newest first', async () => {
    const { prisma, repo } = setup();
    await repo.findByProject('p1');
    expect(prisma.meeting.findMany).toHaveBeenCalledWith({
      where: { projectId: 'p1' },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('findByProjectWithTaskCount includes task count and paginates', async () => {
    const { prisma, repo } = setup();
    await repo.findByProjectWithTaskCount('p1', { skip: 1, take: 2 });
    expect(prisma.meeting.findMany).toHaveBeenCalledWith({
      where: { projectId: 'p1' },
      orderBy: { createdAt: 'desc' },
      skip: 1,
      take: 2,
      include: { _count: { select: { tasks: true } } },
    });
  });

  it('countByProject / findById', async () => {
    const { prisma, repo } = setup();
    prisma.meeting.count.mockResolvedValue(7);
    await expect(repo.countByProject('p1')).resolves.toBe(7);
    await repo.findById('m1');
    expect(prisma.meeting.findUnique).toHaveBeenCalledWith({ where: { id: 'm1' } });
  });

  it('findByIdWithTranscriptsAndTasks orders transcripts by version and tasks by creation', async () => {
    const { prisma, repo } = setup();
    prisma.meeting.findUnique.mockResolvedValue(null);
    await expect(repo.findByIdWithTranscriptsAndTasks('m1')).resolves.toBeNull();
    expect(prisma.meeting.findUnique).toHaveBeenCalledWith({
      where: { id: 'm1' },
      include: {
        transcripts: { orderBy: { version: 'asc' } },
        tasks: { orderBy: { createdAt: 'asc' } },
      },
    });
  });

  it('updateStatus and delete', async () => {
    const { prisma, repo } = setup();
    await repo.updateStatus('m1', 'COMPLETED' as never);
    expect(prisma.meeting.update).toHaveBeenCalledWith({
      where: { id: 'm1' },
      data: { status: 'COMPLETED' },
    });
    await expect(repo.delete('m1')).resolves.toBeUndefined();
    expect(prisma.meeting.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
  });
});
