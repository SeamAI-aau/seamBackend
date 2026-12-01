import { UserService } from './user.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';

jest.mock('bcryptjs', () => ({ compare: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const bcrypt = require('bcryptjs') as { compare: jest.Mock };

describe('UserService', () => {
  const baseUser = {
    id: 'u1',
    email: 'a@b.com',
    name: 'Ann',
    role: 'DEVELOPER',
    githubUsername: null,
    avatarUrl: null,
    avatarPublicId: null,
    voiceSamplePublicId: null,
    voiceSampleUrl: null,
    emailVerifiedAt: null,
    passwordHash: 'hash',
  };

  const setup = () => {
    const userRepo = {
      findById: jest.fn().mockResolvedValue({ ...baseUser }),
      findDevelopers: jest.fn().mockResolvedValue([{ ...baseUser }]),
      countDevelopers: jest.fn().mockResolvedValue(1),
    };
    const cloudinary = {
      uploadAvatar: jest.fn().mockResolvedValue({ url: 'http://img', publicId: 'pid' }),
      uploadVoiceSample: jest.fn().mockResolvedValue({ url: 'http://aud', publicId: 'vpid' }),
      deleteByPublicId: jest.fn().mockResolvedValue(undefined),
      getVoiceSampleStream: jest.fn(),
    };
    const projectService = { getMyInvitations: jest.fn().mockResolvedValue(['inv']) };
    const { prisma, service } = createMockPrisma();
    const svc = new UserService(userRepo as never, cloudinary as never, service, projectService as never);
    return { svc, userRepo, cloudinary, projectService, prisma };
  };

  const expectApp = async (p: Promise<unknown>, status: number, code?: ErrorCode) => {
    const err = (await p.catch((e) => e)) as AppException;
    expect(err).toBeInstanceOf(AppException);
    expect(err.getStatus()).toBe(status);
    if (code) expect(err.errorCode).toBe(code);
  };

  beforeEach(() => bcrypt.compare.mockReset());

  describe('getDevelopers', () => {
    it('rejects non scrum masters', async () => {
      const s = setup();
      await expectApp(s.svc.getDevelopers({ role: 'DEVELOPER' } as never), 403, ErrorCode.FORBIDDEN);
    });
    it('returns paginated items', async () => {
      const s = setup();
      s.userRepo.countDevelopers.mockResolvedValue(45);
      const res = await s.svc.getDevelopers({ role: 'SCRUM_MASTER' } as never, 2, 20);
      expect(s.userRepo.findDevelopers).toHaveBeenCalledWith({ skip: 20, take: 20 });
      expect(res).toMatchObject({ total: 45, page: 2, limit: 20, totalPages: 3 });
      expect(res.items[0]).toMatchObject({ id: 'u1', hasVoiceSample: false, emailVerified: false, projects: [] });
    });
    it('uses defaults and min one page', async () => {
      const s = setup();
      s.userRepo.countDevelopers.mockResolvedValue(0);
      const res = await s.svc.getDevelopers({ role: 'SCRUM_MASTER' } as never);
      expect(res).toMatchObject({ page: 1, limit: 20, totalPages: 1 });
    });
  });

  describe('getMe / invitations', () => {
    it('returns user with projects and mapped flags', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({
        ...baseUser,
        githubUsername: 'gh',
        avatarUrl: 'x',
        voiceSamplePublicId: 'v',
        emailVerifiedAt: new Date(),
      });
      s.prisma.project.findMany.mockResolvedValue([{ id: 'p', name: 'P' }]);
      const res = await s.svc.getMe('u1');
      expect(res).toMatchObject({
        githubUsername: 'gh',
        avatarUrl: 'x',
        hasVoiceSample: true,
        emailVerified: true,
        projects: [{ id: 'p', name: 'P' }],
      });
    });
    it('401 when missing', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      s.prisma.project.findMany.mockResolvedValue([]);
      await expectApp(s.svc.getMe('u1'), 401, ErrorCode.UNAUTHORIZED);
    });
    it('delegates invitations', async () => {
      const s = setup();
      expect(await s.svc.getMyInvitations('u1')).toEqual(['inv']);
    });
  });

  describe('updateProfile', () => {
    it('401 when user missing', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expectApp(s.svc.updateProfile('u1', { name: 'x' } as never), 401);
    });
    it('400 when nothing to update', async () => {
      const s = setup();
      await expectApp(s.svc.updateProfile('u1', {} as never), 400, ErrorCode.VALIDATION_ERROR);
    });
    it('trims name and github username', async () => {
      const s = setup();
      s.prisma.user.update.mockResolvedValue({ ...baseUser, name: 'New' });
      s.prisma.project.findMany.mockResolvedValue([]);
      const res = await s.svc.updateProfile('u1', { name: ' New ', githubUsername: ' gh ' } as never);
      expect(s.prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { name: 'New', githubUsername: 'gh' },
      });
      expect(res.name).toBe('New');
    });
    it('clears blank github username to null', async () => {
      const s = setup();
      s.prisma.user.update.mockResolvedValue({ ...baseUser });
      s.prisma.project.findMany.mockResolvedValue([]);
      await s.svc.updateProfile('u1', { githubUsername: '   ' } as never);
      expect(s.prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { githubUsername: null } });
    });
  });

  describe('uploadAvatar', () => {
    const file = (o = {}) => ({ mimetype: 'image/png', size: 100, ...o }) as never;
    it('400 when no file', async () => {
      await expectApp(setup().svc.uploadAvatar('u1', undefined as never), 400);
    });
    it('400 for bad or missing mime', async () => {
      const s = setup();
      await expectApp(s.svc.uploadAvatar('u1', file({ mimetype: 'text/plain' })), 400);
      await expectApp(s.svc.uploadAvatar('u1', file({ mimetype: undefined })), 400);
    });
    it('400 when too large', async () => {
      await expectApp(setup().svc.uploadAvatar('u1', file({ size: 3 * 1024 * 1024 })), 400);
    });
    it('401 when user missing', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expectApp(s.svc.uploadAvatar('u1', file()), 401);
    });
    it('uploads without deleting when no previous avatar', async () => {
      const s = setup();
      const res = await s.svc.uploadAvatar('u1', file());
      expect(res).toEqual({ status: 'uploaded', avatarUrl: 'http://img' });
      expect(s.cloudinary.deleteByPublicId).not.toHaveBeenCalled();
      expect(s.prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { avatarUrl: 'http://img', avatarPublicId: 'pid' },
      });
    });
    it('deletes old avatar and tolerates delete failure', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ ...baseUser, avatarPublicId: 'old' });
      s.cloudinary.deleteByPublicId.mockRejectedValue(new Error('x'));
      const res = await s.svc.uploadAvatar('u1', file());
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledWith('old', 'image');
      expect(res.status).toBe('uploaded');
    });
  });

  describe('uploadVoiceSample', () => {
    it('401 when user missing', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expectApp(s.svc.uploadVoiceSample('u1', {} as never), 401);
    });
    it('uploads, deletes previous (tolerating failure)', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ ...baseUser, voiceSamplePublicId: 'old' });
      s.cloudinary.deleteByPublicId.mockRejectedValue(new Error('x'));
      const res = await s.svc.uploadVoiceSample('u1', {} as never);
      expect(res).toEqual({ status: 'uploaded', hasVoiceSample: true });
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledWith('old');
      expect(s.prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { voiceSampleUrl: 'http://aud', voiceSamplePublicId: 'vpid' },
      });
    });
    it('skips delete without previous sample', async () => {
      const s = setup();
      await s.svc.uploadVoiceSample('u1', {} as never);
      expect(s.cloudinary.deleteByPublicId).not.toHaveBeenCalled();
    });
  });

  describe('streamVoiceSample', () => {
    const mkRes = () => ({ set: jest.fn(), status: jest.fn().mockReturnThis(), end: jest.fn(), headersSent: false });
    it('404 when missing user or sample fields', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expectApp(s.svc.streamVoiceSample('u1', mkRes() as never), 404);
      s.userRepo.findById.mockResolvedValue({ ...baseUser, voiceSamplePublicId: 'v', voiceSampleUrl: null });
      await expectApp(s.svc.streamVoiceSample('u1', mkRes() as never), 404);
      s.userRepo.findById.mockResolvedValue({ ...baseUser, voiceSamplePublicId: null, voiceSampleUrl: 'u' });
      await expectApp(s.svc.streamVoiceSample('u1', mkRes() as never), 404);
    });
    it('pipes the stream with headers and handles stream errors', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ ...baseUser, voiceSamplePublicId: 'v', voiceSampleUrl: 'u' });
      const handlers: Record<string, () => void> = {};
      const stream = {
        headers: { 'content-type': 'audio/mpeg' },
        on: jest.fn((e: string, h: () => void) => (handlers[e] = h)),
        pipe: jest.fn(),
      };
      s.cloudinary.getVoiceSampleStream.mockResolvedValue(stream);
      const res = mkRes();
      await s.svc.streamVoiceSample('u1', res as never);
      expect(res.set).toHaveBeenCalledWith({
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, max-age=0, must-revalidate',
      });
      expect(stream.pipe).toHaveBeenCalledWith(res);
      handlers.error();
      expect(res.status).toHaveBeenCalledWith(502);
      expect(res.end).toHaveBeenCalled();
      res.status.mockClear();
      res.headersSent = true;
      handlers.error();
      expect(res.status).not.toHaveBeenCalled();
    });
    it('falls back to audio/* content type', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ ...baseUser, voiceSamplePublicId: 'v', voiceSampleUrl: 'u' });
      s.cloudinary.getVoiceSampleStream.mockResolvedValue({ headers: {}, on: jest.fn(), pipe: jest.fn() });
      const res = mkRes();
      await s.svc.streamVoiceSample('u1', res as never);
      expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ 'Content-Type': 'audio/*' }));
    });
  });

  describe('transferOwnership', () => {
    it('404 / 403 / 400 / 400 guards', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue(null);
      await expectApp(s.svc.transferOwnership('u1', 'p', 'u2'), 404);
      s.prisma.project.findUnique.mockResolvedValue({ id: 'p', ownerId: 'other', name: 'P' });
      await expectApp(s.svc.transferOwnership('u1', 'p', 'u2'), 403, ErrorCode.FORBIDDEN);
      s.prisma.project.findUnique.mockResolvedValue({ id: 'p', ownerId: 'u1', name: 'P' });
      await expectApp(s.svc.transferOwnership('u1', 'p', 'u1'), 400);
      s.prisma.projectMember.findFirst.mockResolvedValue(null);
      await expectApp(s.svc.transferOwnership('u1', 'p', 'u2'), 400);
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });
    it('401 when the old owner record cannot be loaded', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ id: 'p', ownerId: 'u1', name: 'P' });
      s.prisma.projectMember.findFirst.mockResolvedValue({ id: 'm1' });
      s.userRepo.findById.mockResolvedValue(null);
      await expectApp(s.svc.transferOwnership('u1', 'p', 'u2'), 401);
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });
    it('transfers atomically', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ id: 'p', ownerId: 'u1', name: 'P' });
      s.prisma.projectMember.findFirst.mockResolvedValue({ id: 'm1' });
      const res = await s.svc.transferOwnership('u1', 'p', 'u2');
      expect(s.prisma.project.update).toHaveBeenCalledWith({ where: { id: 'p' }, data: { ownerId: 'u2' } });
      expect(s.prisma.projectMember.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
      // old owner stays on as an ACTIVE member inside the same transaction
      expect(s.prisma.projectMember.create).toHaveBeenCalledWith({
        data: { projectId: 'p', userId: 'u1', email: 'a@b.com', status: 'ACTIVE' },
      });
      expect(s.prisma.$transaction.mock.calls[0][0]).toHaveLength(3);
      expect(s.prisma.$transaction).toHaveBeenCalled();
      expect(res.message).toContain('"P"');
    });
  });

  it('getOwnedProjects queries by owner', async () => {
    const s = setup();
    s.prisma.project.findMany.mockResolvedValue([{ id: 'p' }]);
    expect(await s.svc.getOwnedProjects('u1')).toEqual([{ id: 'p' }]);
    expect(s.prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: 'u1' } }));
  });

  describe('deleteAccount', () => {
    it('401 when user missing', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expectApp(s.svc.deleteAccount('u1', 'pw'), 401);
    });
    it('400 for oauth-only account', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ ...baseUser, passwordHash: null });
      await expectApp(s.svc.deleteAccount('u1', 'pw'), 400);
    });
    it('401 on wrong password', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(false);
      await expectApp(s.svc.deleteAccount('u1', 'pw'), 401, ErrorCode.INVALID_CREDENTIALS);
    });
    it('blocks when owning projects', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(true);
      s.prisma.project.findMany.mockResolvedValue([{ id: 'p', name: 'A' }, { id: 'q', name: 'B' }]);
      const err = (await s.svc.deleteAccount('u1', 'pw').catch((e) => e)) as AppException;
      expect(err.getStatus()).toBe(400);
      expect(JSON.stringify(err.getResponse())).toContain('A, B');
    });
    it('blocks when active member of projects', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(true);
      s.prisma.project.findMany.mockResolvedValue([]);
      s.prisma.projectMember.findMany.mockResolvedValue([{ project: { name: 'X' } }]);
      const err = (await s.svc.deleteAccount('u1', 'pw').catch((e) => e)) as AppException;
      expect(err.getStatus()).toBe(400);
      expect(JSON.stringify(err.getResponse())).toContain('X');
    });
    it('deletes account, cleans assets (tolerating failures) and reassigns meetings', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(true);
      s.userRepo.findById.mockResolvedValue({ ...baseUser, avatarPublicId: 'a', voiceSamplePublicId: 'v' });
      s.cloudinary.deleteByPublicId.mockRejectedValue(new Error('x'));
      s.prisma.project.findMany.mockResolvedValue([]);
      s.prisma.projectMember.findMany.mockResolvedValue([]);
      s.prisma.meeting.findMany.mockResolvedValue([
        { id: 'm1', projectId: 'p1' },
        { id: 'm2', projectId: 'gone' },
      ]);
      s.prisma.project.findMany
        .mockResolvedValueOnce([]) // owned projects
        .mockResolvedValueOnce([{ id: 'p1', ownerId: 'owner' }]); // batched meeting projects
      const res = await s.svc.deleteAccount('u1', 'pw');
      expect(res.message).toBe('Account deleted successfully');
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledTimes(2);
      expect(s.prisma.project.findUnique).not.toHaveBeenCalled();
      expect(s.prisma.project.findMany).toHaveBeenCalledTimes(2);
      expect(s.prisma.project.findMany).toHaveBeenLastCalledWith({
        where: { id: { in: ['p1', 'gone'] } },
        select: { id: true, ownerId: true },
      });
      expect(s.prisma.meeting.update).toHaveBeenCalledTimes(1);
      expect(s.prisma.meeting.update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { createdById: 'owner' } });
      expect(s.prisma.user.delete).toHaveBeenCalledWith({ where: { id: 'u1' } });
      expect(s.prisma.$transaction).toHaveBeenCalled();
    });
    it('deletes Cloudinary assets only after the DB transaction commits', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(true);
      s.userRepo.findById.mockResolvedValue({ ...baseUser, avatarPublicId: 'a', voiceSamplePublicId: 'v' });
      s.prisma.project.findMany.mockResolvedValue([]);
      s.prisma.projectMember.findMany.mockResolvedValue([]);
      s.prisma.meeting.findMany.mockResolvedValue([]);
      const order: string[] = [];
      s.prisma.$transaction.mockImplementation(async () => {
        order.push('tx');
        return [];
      });
      s.cloudinary.deleteByPublicId.mockImplementation(async () => {
        order.push('cloud');
      });
      await s.svc.deleteAccount('u1', 'pw');
      expect(order).toEqual(['tx', 'cloud', 'cloud']);
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledWith('a', 'image');
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledWith('v', undefined);
    });
    it('does not delete Cloudinary assets when the DB transaction fails', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(true);
      s.userRepo.findById.mockResolvedValue({ ...baseUser, avatarPublicId: 'a', voiceSamplePublicId: 'v' });
      s.prisma.project.findMany.mockResolvedValue([]);
      s.prisma.projectMember.findMany.mockResolvedValue([]);
      s.prisma.meeting.findMany.mockResolvedValue([]);
      s.prisma.$transaction.mockRejectedValue(new Error('db'));
      await expect(s.svc.deleteAccount('u1', 'pw')).rejects.toThrow('db');
      expect(s.cloudinary.deleteByPublicId).not.toHaveBeenCalled();
    });
    it('deletes simple account with no assets', async () => {
      const s = setup();
      bcrypt.compare.mockResolvedValue(true);
      s.prisma.project.findMany.mockResolvedValue([]);
      s.prisma.projectMember.findMany.mockResolvedValue([]);
      s.prisma.meeting.findMany.mockResolvedValue([]);
      await s.svc.deleteAccount('u1', 'pw');
      expect(s.cloudinary.deleteByPublicId).not.toHaveBeenCalled();
    });
  });

  describe('leaveProject', () => {
    it('404 for missing project', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue(null);
      await expectApp(s.svc.leaveProject('u1', 'p'), 404);
    });
    it('403 for owner', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ ownerId: 'u1', name: 'P' });
      await expectApp(s.svc.leaveProject('u1', 'p'), 403, ErrorCode.FORBIDDEN);
    });
    it('404 if not an active member', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ ownerId: 'o', name: 'P' });
      s.prisma.projectMember.findFirst.mockResolvedValue(null);
      await expectApp(s.svc.leaveProject('u1', 'p'), 404);
    });
    it('removes membership', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ ownerId: 'o', name: 'P' });
      s.prisma.projectMember.findFirst.mockResolvedValue({ id: 'm1' });
      const res = await s.svc.leaveProject('u1', 'p');
      expect(s.prisma.projectMember.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
      expect(res.message).toBe('You have left "P"');
    });
  });
});
