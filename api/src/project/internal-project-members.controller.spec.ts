import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { InternalProjectMembersController } from './internal-project-members.controller';

describe('InternalProjectMembersController', () => {
  const cfg: Record<string, string> = {
    WORKER_SECRET: 'shh',
    INTERNAL_API_KEY: 'key',
    INTERNAL_SECRET: 'sec',
  };
  const setup = (conf: Record<string, string> = cfg) => {
    const config = { get: jest.fn((k: string) => conf[k]) };
    const repo = { findMembersByProject: jest.fn().mockResolvedValue([]) };
    const prisma = { project: { findUnique: jest.fn().mockResolvedValue(null) } };
    return { ctrl: new InternalProjectMembersController(config as never, repo as never, prisma as never), repo, prisma };
  };
  const ok = { 'x-worker-secret': 'shh' };

  describe('auth', () => {
    it('accepts worker secret', async () => {
      const s = setup();
      await expect(s.ctrl.getMemberDirectory('p1', ok)).resolves.toEqual({ members: [] });
    });
    it('accepts internal key + secret pair', async () => {
      const s = setup();
      await expect(
        s.ctrl.getMemberDirectory('p1', { 'x-internal-key': 'key', 'x-internal-secret': 'sec' }),
      ).resolves.toEqual({ members: [] });
    });
    it.each([
      [{}],
      [{ 'x-worker-secret': 'bad' }],
      [{ 'x-internal-key': 'key' }],
      [{ 'x-internal-key': 'key', 'x-internal-secret': 'bad' }],
      [{ 'x-internal-secret': 'sec' }],
    ])('rejects %p', async (h) => {
      const s = setup();
      await expect(s.ctrl.getMemberDirectory('p1', h)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(s.prisma.project.findUnique).not.toHaveBeenCalled();
    });
    it('rejects when nothing is configured', async () => {
      const s = setup({});
      await expect(s.ctrl.getMemberDirectory('p1', ok)).rejects.toThrow('Invalid internal service credentials');
    });
  });

  it.each([[undefined], [''], ['   ']])('400 for missing project_id %p', async (id) => {
    const s = setup();
    await expect(s.ctrl.getMemberDirectory(id as never, ok)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns empty members when project not found', async () => {
    const s = setup();
    expect(await s.ctrl.getMemberDirectory(' p1 ', ok)).toEqual({ members: [] });
    expect(s.prisma.project.findUnique.mock.calls[0][0].where).toEqual({ id: 'p1' });
    expect(s.repo.findMembersByProject).toHaveBeenCalledWith('p1');
  });

  it('builds directory from owner and active members with aliases, deduped', async () => {
    const s = setup();
    const owner = { id: 'o', name: 'Olivia  Stone', email: 'Olivia.Stone@x.com', role: 'SM' };
    s.prisma.project.findUnique.mockResolvedValue({ id: 'p1', owner });
    s.repo.findMembersByProject.mockResolvedValue([
      { status: 'ACTIVE', userId: 'o', user: { ...owner, name: 'Olivia Dup' } },
      { status: 'ACTIVE', userId: 'd', user: { id: 'd', name: null, email: 'dev_one@x.com', role: 'DEV' } },
      { status: 'PENDING', userId: 'e', user: { id: 'e', name: 'E', email: 'e@x', role: 'DEV' } },
      { status: 'ACTIVE', userId: null, user: { id: 'f', name: 'F', email: 'f@x', role: 'DEV' } },
      { status: 'ACTIVE', userId: 'g', user: null },
    ]);
    const { members } = await s.ctrl.getMemberDirectory('p1', ok);
    expect(members.map((m) => m.id)).toEqual(['o', 'd']);
    expect(members[0].name).toBe('Olivia Dup');
    expect(members[0].aliases).toEqual(
      expect.arrayContaining(['olivia dup', 'olivia', 'dup', 'olivia.stone@x.com', 'olivia.stone', 'olivia stone']),
    );
    expect(members[1]).toEqual({
      id: 'd',
      name: null,
      email: 'dev_one@x.com',
      role: 'DEV',
      aliases: ['dev_one@x.com', 'dev_one', 'dev one'],
    });
  });

  it('handles project without owner and skips 1-char name tokens', async () => {
    const s = setup();
    s.prisma.project.findUnique.mockResolvedValue({ id: 'p1', owner: null });
    s.repo.findMembersByProject.mockResolvedValue([
      { status: 'ACTIVE', userId: 'a', user: { id: 'a', name: 'A Bo', email: '', role: 'DEV' } },
    ]);
    const { members } = await s.ctrl.getMemberDirectory('p1', ok);
    expect(members[0].aliases).toEqual(['a bo', 'bo']);
  });
});
