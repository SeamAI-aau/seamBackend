import { ProjectService } from './project.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

const flush = () => new Promise((r) => setImmediate(r));

const setup = (config: Record<string, string> = {}) => {
  const repo = {
    createProject: jest.fn(),
    findUserProjects: jest.fn().mockResolvedValue([]),
    countUserProjects: jest.fn().mockResolvedValue(0),
    findById: jest.fn(),
    isOwner: jest.fn().mockResolvedValue(false),
    isMember: jest.fn().mockResolvedValue(false),
    updateProject: jest.fn(),
    findMemberByProjectAndEmail: jest.fn().mockResolvedValue(null),
    addMemberByEmail: jest.fn(),
    findPendingInvite: jest.fn(),
    acceptInvite: jest.fn(),
    deleteMember: jest.fn().mockResolvedValue({ deleted: true }),
    findPendingInvitationsByEmail: jest.fn(),
    findMemberById: jest.fn(),
    findMemberByProjectAndUserId: jest.fn(),
    findMembersByProject: jest.fn().mockResolvedValue([]),
    countMembersByProject: jest.fn().mockResolvedValue(0),
  };
  const userRepo = { findById: jest.fn(), findByEmail: jest.fn() };
  const logger = { log: jest.fn(), warn: jest.fn() };
  const activityLog = { log: jest.fn().mockResolvedValue(undefined) };
  const notification = {
    notify: jest.fn().mockResolvedValue(undefined),
    notifyEmailOnly: jest.fn().mockResolvedValue(true),
    isEmailConfigured: jest.fn().mockReturnValue(true),
  };
  const configService = { get: jest.fn((k: string) => config[k]) };
  const { prisma, service } = createMockPrisma();
  const svc = new ProjectService(
    repo as never,
    userRepo as never,
    service,
    logger as never,
    activityLog as never,
    notification as never,
    configService as never,
  );
  return { svc, repo, userRepo, logger, activityLog, notification, prisma };
};

type S = ReturnType<typeof setup>;
const asOwner = (s: S, project: Record<string, unknown> = {}) => {
  s.repo.findById.mockResolvedValue({ id: 'p1', name: 'Proj', ownerId: 'o1', ...project });
  s.repo.isOwner.mockResolvedValue(true);
};

describe('ProjectService', () => {
  describe('createProject', () => {
    it('rejects non scrum masters', async () => {
      const s = setup();
      await expect(
        s.svc.createProject({ userId: 'u', role: 'DEVELOPER' } as never, { name: 'x' } as never),
      ).rejects.toMatchObject({ errorCode: 'FORBIDDEN', status: 403 });
    });
    it('creates a project for a scrum master', async () => {
      const s = setup();
      s.repo.createProject.mockResolvedValue({ id: 'p1' });
      const res = await s.svc.createProject(
        { userId: 'u', role: 'SCRUM_MASTER' } as never,
        { name: 'n', description: 'd' } as never,
      );
      expect(res).toEqual({ id: 'p1' });
      expect(s.repo.createProject).toHaveBeenCalledWith({ name: 'n', description: 'd', ownerId: 'u' });
    });
  });

  describe('getUserProjects', () => {
    it('paginates with defaults and min 1 page', async () => {
      const s = setup();
      const res = await s.svc.getUserProjects('u');
      expect(res).toEqual({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
      expect(s.repo.findUserProjects).toHaveBeenCalledWith('u', { skip: 0, take: 20 });
    });
    it('computes skip and totalPages', async () => {
      const s = setup();
      s.repo.countUserProjects.mockResolvedValue(25);
      const res = await s.svc.getUserProjects('u', 3, 10);
      expect(s.repo.findUserProjects).toHaveBeenCalledWith('u', { skip: 20, take: 10 });
      expect(res.totalPages).toBe(3);
    });
  });

  describe('getProject / getProjectMembers access checks', () => {
    it.each(['getProject', 'getProjectMembers', 'getProjectConfig', 'getProjectDashboard', 'getDeveloperDashboard', 'getProjectBlockers'] as const)(
      '%s: 404 when missing and 403 for outsiders',
      async (m) => {
        const s = setup();
        s.repo.findById.mockResolvedValue(null);
        await expect((s.svc as never as Record<string, (...a: unknown[]) => Promise<unknown>>)[m]('p1', 'u')).rejects.toMatchObject({
          errorCode: 'PROJECT_NOT_FOUND',
        });
        s.repo.findById.mockResolvedValue({ id: 'p1', ownerId: 'o1' });
        await expect((s.svc as never as Record<string, (...a: unknown[]) => Promise<unknown>>)[m]('p1', 'u')).rejects.toMatchObject({
          errorCode: 'FORBIDDEN',
          status: 403,
        });
      },
    );

    it('getProject returns for owner and for member', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue({ id: 'p1' });
      s.repo.isMember.mockResolvedValue(true);
      await expect(s.svc.getProject('p1', 'u')).resolves.toEqual({ id: 'p1' });
      s.repo.isMember.mockResolvedValue(false);
      s.repo.isOwner.mockResolvedValue(true);
      await expect(s.svc.getProject('p1', 'u')).resolves.toEqual({ id: 'p1' });
    });
  });

  describe('updateProject', () => {
    it('404 when project missing', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue(null);
      await expect(s.svc.updateProject('p1', 'u', {} as never)).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    });
    it('403 for non owner', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue({ id: 'p1' });
      await expect(s.svc.updateProject('p1', 'u', {} as never)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
    it('returns the project unchanged when no fields provided', async () => {
      const s = setup();
      asOwner(s);
      const res = await s.svc.updateProject('p1', 'o1', {} as never);
      expect(res).toMatchObject({ id: 'p1' });
      expect(s.repo.updateProject).not.toHaveBeenCalled();
    });
    it('only forwards defined fields', async () => {
      const s = setup();
      asOwner(s);
      s.repo.updateProject.mockResolvedValue({ id: 'p1', name: 'N' });
      const body = { name: 'N', description: 'D', githubRepoUrl: 'g', jiraProjectKey: 'J' };
      await s.svc.updateProject('p1', 'o1', body as never);
      expect(s.repo.updateProject).toHaveBeenCalledWith('p1', body);
      await s.svc.updateProject('p1', 'o1', { name: 'only' } as never);
      expect(s.repo.updateProject).toHaveBeenLastCalledWith('p1', { name: 'only' });
    });
  });

  describe('addMemberByEmail', () => {
    const memberRow = { id: 'm1', email: 'a@b.com', status: 'PENDING', userId: null };
    const ready = (s: S) => {
      asOwner(s);
      s.userRepo.findById.mockResolvedValue({ email: 'owner@x.com' });
      s.userRepo.findByEmail.mockResolvedValue(null);
      s.repo.addMemberByEmail.mockResolvedValue({ member: memberRow, pending: true });
    };

    it('403 for non owner', async () => {
      const s = setup();
      await expect(s.svc.addMemberByEmail('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
    it('404 when project missing', async () => {
      const s = setup();
      s.repo.isOwner.mockResolvedValue(true);
      s.repo.findById.mockResolvedValue(null);
      await expect(s.svc.addMemberByEmail('p1', 'o1', 'a@b.com')).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    });
    it('rejects inviting yourself (case/whitespace insensitive)', async () => {
      const s = setup();
      ready(s);
      await expect(s.svc.addMemberByEmail('p1', 'o1', '  OWNER@x.com ')).rejects.toMatchObject({
        errorCode: 'VALIDATION_ERROR',
        status: 400,
      });
    });
    it('continues when the owner cannot be loaded', async () => {
      const s = setup();
      ready(s);
      s.userRepo.findById.mockResolvedValue(null);
      await expect(s.svc.addMemberByEmail('p1', 'o1', 'a@b.com')).resolves.toMatchObject({ id: 'm1' });
    });
    it('conflicts on a pending invite', async () => {
      const s = setup();
      ready(s);
      s.repo.findMemberByProjectAndEmail.mockResolvedValue({ id: 'm9', status: 'PENDING' });
      await expect(s.svc.addMemberByEmail('p1', 'o1', 'A@b.com')).rejects.toMatchObject({
        errorCode: 'CONFLICT',
        status: 409,
        message: 'An invitation for this email is already pending',
      });
      expect(s.repo.findMemberByProjectAndEmail).toHaveBeenCalledWith('p1', 'a@b.com');
    });
    it('conflicts on an existing member', async () => {
      const s = setup();
      ready(s);
      s.repo.findMemberByProjectAndEmail.mockResolvedValue({ id: 'm9', status: 'ACTIVE' });
      await expect(s.svc.addMemberByEmail('p1', 'o1', 'a@b.com')).rejects.toMatchObject({
        errorCode: 'CONFLICT',
        message: 'User is already a member of this project',
      });
    });
    it('sends sign-up invite email, logs activity, and returns member (APP_URL trimmed)', async () => {
      const s = setup({ APP_URL: 'https://app.test//' });
      ready(s);
      const res = await s.svc.addMemberByEmail('p1', 'o1', 'a@b.com');
      expect(res).toEqual({ id: 'm1', email: 'a@b.com', status: 'PENDING', userId: null, pending: true });
      const arg = s.notification.notifyEmailOnly.mock.calls[0][0];
      expect(arg.to).toBe('a@b.com');
      expect(arg.actionUrl).toBe('https://app.test/auth/invite?projectId=p1&email=a%40b.com&auth=sign-up');
      expect(arg.title).toContain('Proj');
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'invitation.sent', entityId: 'm1' }));
    });
    it('uses FRONTEND_URL then default, and sign-in for existing users', async () => {
      const s = setup({ FRONTEND_URL: 'https://fe.test' });
      ready(s);
      s.userRepo.findByEmail.mockResolvedValue({ id: 'x' });
      await s.svc.addMemberByEmail('p1', 'o1', 'a@b.com');
      expect(s.notification.notifyEmailOnly.mock.calls[0][0].actionUrl).toBe(
        'https://fe.test/auth/invite?projectId=p1&email=a%40b.com&auth=sign-in',
      );
      const s2 = setup();
      ready(s2);
      await s2.svc.addMemberByEmail('p1', 'o1', 'a@b.com');
      expect(s2.notification.notifyEmailOnly.mock.calls[0][0].actionUrl).toMatch(/^https:\/\/app\.seam\.dev\//);
    });
    it('swallows activity log failures', async () => {
      const s = setup();
      ready(s);
      s.activityLog.log.mockRejectedValue(new Error('x'));
      await s.svc.addMemberByEmail('p1', 'o1', 'a@b.com');
      await flush();
      expect(s.logger.warn).toHaveBeenCalled();
    });
    it('rolls back and errors (SMTP configured hint) when email throws', async () => {
      const s = setup();
      ready(s);
      s.notification.notifyEmailOnly.mockRejectedValue(new Error('smtp'));
      await expect(s.svc.addMemberByEmail('p1', 'o1', 'a@b.com')).rejects.toMatchObject({
        errorCode: 'INTERNAL_SERVER_ERROR',
        status: 500,
        message: expect.stringContaining('Check SMTP credentials'),
      });
      expect(s.repo.deleteMember).toHaveBeenCalledWith('m1');
      expect(s.logger.warn).toHaveBeenCalled();
    });
    it('rolls back with not-configured hint when email returns false', async () => {
      const s = setup();
      ready(s);
      s.notification.notifyEmailOnly.mockResolvedValue(false);
      s.notification.isEmailConfigured.mockReturnValue(false);
      await expect(s.svc.addMemberByEmail('p1', 'o1', 'a@b.com')).rejects.toMatchObject({
        message: expect.stringContaining('not configured'),
      });
    });
    it('skips email and log when not pending, returning userId', async () => {
      const s = setup();
      ready(s);
      s.repo.addMemberByEmail.mockResolvedValue({
        member: { ...memberRow, status: 'ACTIVE', userId: 'u7' },
        pending: false,
      });
      const res = await s.svc.addMemberByEmail('p1', 'o1', 'a@b.com');
      expect(res).toMatchObject({ userId: 'u7', pending: false });
      expect(s.notification.notifyEmailOnly).not.toHaveBeenCalled();
      expect(s.activityLog.log).not.toHaveBeenCalled();
    });
  });

  describe('acceptInvite', () => {
    const ready = (s: S) => {
      s.repo.findById.mockResolvedValue({ id: 'p1', name: 'Proj', ownerId: 'o1' });
      s.repo.findPendingInvite.mockResolvedValue({ id: 'pm1' });
      s.userRepo.findById.mockResolvedValue({ email: 'A@b.com', name: 'Ann' });
      s.repo.isMember.mockResolvedValue(false);
      s.repo.acceptInvite.mockResolvedValue({ id: 'pm1', status: 'ACTIVE' });
    };
    it('404 for missing project / missing invite', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue(null);
      await expect(s.svc.acceptInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
      ready(s);
      s.repo.findPendingInvite.mockResolvedValue(null);
      await expect(s.svc.acceptInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'NOT_FOUND' });
    });
    it('403 when the user is missing or email differs', async () => {
      const s = setup();
      ready(s);
      s.userRepo.findById.mockResolvedValue(null);
      await expect(s.svc.acceptInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.userRepo.findById.mockResolvedValue({ email: 'other@b.com' });
      await expect(s.svc.acceptInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.userRepo.findById.mockResolvedValue({ email: undefined });
      await expect(s.svc.acceptInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
    it('409 and deletes the stale invite when already a member', async () => {
      const s = setup();
      ready(s);
      s.repo.isMember.mockResolvedValue(true);
      await expect(s.svc.acceptInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'CONFLICT' });
      expect(s.repo.deleteMember).toHaveBeenCalledWith('pm1');
    });
    it('accepts, logs and notifies the owner', async () => {
      const s = setup();
      ready(s);
      const res = await s.svc.acceptInvite('p1', 'u', ' a@B.com ');
      expect(res).toEqual({ id: 'pm1', status: 'ACTIVE' });
      expect(s.repo.acceptInvite).toHaveBeenCalledWith('p1', 'a@b.com', 'u');
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'invitation.accepted' }));
      expect(s.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'o1', type: 'invitation_accepted', title: 'Ann joined the project' }),
      );
    });
    it('falls back to email in the title when user has no name', async () => {
      const s = setup();
      ready(s);
      s.userRepo.findById.mockResolvedValue({ email: 'a@b.com', name: null });
      await s.svc.acceptInvite('p1', 'u', 'a@b.com');
      expect(s.notification.notify.mock.calls[0][0].title).toBe('a@b.com joined the project');
    });
    it('does not notify when the accepter is the owner; swallows failures', async () => {
      const s = setup();
      ready(s);
      await s.svc.acceptInvite('p1', 'o1', 'a@b.com');
      expect(s.notification.notify).not.toHaveBeenCalled();
      const s2 = setup();
      ready(s2);
      s2.activityLog.log.mockRejectedValue(new Error('x'));
      s2.notification.notify.mockRejectedValue(new Error('y'));
      await s2.svc.acceptInvite('p1', 'u', 'a@b.com');
      await flush();
      expect(s2.logger.warn).toHaveBeenCalledTimes(2);
    });
    it('skips owner notification when project has no owner', async () => {
      const s = setup();
      ready(s);
      s.repo.findById.mockResolvedValue({ id: 'p1', name: 'P', ownerId: null });
      await s.svc.acceptInvite('p1', 'u', 'a@b.com');
      expect(s.notification.notify).not.toHaveBeenCalled();
    });
  });

  describe('declineInvite', () => {
    it('403 when email mismatch or user missing', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expect(s.svc.declineInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.userRepo.findById.mockResolvedValue({ email: 'x@b.com' });
      await expect(s.svc.declineInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
    it('404 when no pending invite', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ email: 'a@b.com' });
      s.repo.findPendingInvite.mockResolvedValue(null);
      await expect(s.svc.declineInvite('p1', 'u', 'a@b.com')).rejects.toMatchObject({ errorCode: 'NOT_FOUND' });
    });
    it('deletes the invite', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ email: ' A@b.com' });
      s.repo.findPendingInvite.mockResolvedValue({ id: 'pm1' });
      await expect(s.svc.declineInvite('p1', 'u', 'a@b.com')).resolves.toEqual({ message: 'Invitation declined' });
      expect(s.repo.deleteMember).toHaveBeenCalledWith('pm1');
    });
  });

  describe('getMyInvitations', () => {
    it('returns empty without a user or email', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue(null);
      await expect(s.svc.getMyInvitations('u')).resolves.toEqual({ items: [] });
      s.userRepo.findById.mockResolvedValue({ email: '' });
      await expect(s.svc.getMyInvitations('u')).resolves.toEqual({ items: [] });
      expect(s.repo.findPendingInvitationsByEmail).not.toHaveBeenCalled();
    });
    it('maps pending invitations', async () => {
      const s = setup();
      s.userRepo.findById.mockResolvedValue({ email: 'a@b.com' });
      s.repo.findPendingInvitationsByEmail.mockResolvedValue([
        { projectId: 'p1', projectName: 'P', email: 'a@b.com', inviterName: 'I', memberId: 'm1', extra: 1 },
      ]);
      await expect(s.svc.getMyInvitations('u')).resolves.toEqual({
        items: [{ projectId: 'p1', projectName: 'P', email: 'a@b.com', inviterName: 'I', memberId: 'm1', status: 'PENDING' }],
      });
    });
  });

  describe('removeMember', () => {
    it('403 for non owner; 404 for missing project', async () => {
      const s = setup();
      await expect(s.svc.removeMember('p1', 'm1', 'u')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.repo.isOwner.mockResolvedValue(true);
      s.repo.findById.mockResolvedValue(null);
      await expect(s.svc.removeMember('p1', 'm1', 'o1')).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    });
    it('404 when member not found by id or user id', async () => {
      const s = setup();
      asOwner(s);
      s.repo.findMemberById.mockResolvedValue({ id: 'm1', projectId: 'other' });
      s.repo.findMemberByProjectAndUserId.mockResolvedValue(null);
      await expect(s.svc.removeMember('p1', 'm1', 'o1')).rejects.toMatchObject({ errorCode: 'NOT_FOUND' });
      expect(s.repo.findMemberByProjectAndUserId).toHaveBeenCalledWith('p1', 'm1');
    });
    it('refuses to remove the owner', async () => {
      const s = setup();
      asOwner(s);
      s.repo.findMemberById.mockResolvedValue({ id: 'm1', projectId: 'p1', userId: 'o1' });
      await expect(s.svc.removeMember('p1', 'm1', 'o1')).rejects.toMatchObject({ errorCode: 'FORBIDDEN', status: 403 });
    });
    it('removes an active member, logs and notifies', async () => {
      const s = setup();
      asOwner(s);
      s.repo.findMemberById.mockResolvedValue({ id: 'm1', projectId: 'p1', userId: 'u2', status: 'ACTIVE', email: 'e' });
      const res = await s.svc.removeMember('p1', 'm1', 'o1');
      expect(res).toEqual({ deleted: true });
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.removed' }));
      expect(s.notification.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u2', type: 'member_removed' }));
    });
    it('cancels a pending invite found via user id without notifying; swallows failures', async () => {
      const s = setup();
      asOwner(s);
      s.repo.findMemberById.mockResolvedValue(null);
      s.repo.findMemberByProjectAndUserId.mockResolvedValue({ id: 'm2', userId: null, status: 'PENDING', email: 'e' });
      s.activityLog.log.mockRejectedValue(new Error('x'));
      await s.svc.removeMember('p1', 'u2', 'o1');
      await flush();
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'invitation.cancelled' }));
      expect(s.notification.notify).not.toHaveBeenCalled();
      expect(s.logger.warn).toHaveBeenCalled();
    });
    it('swallows notification failures', async () => {
      const s = setup();
      asOwner(s);
      s.repo.findMemberById.mockResolvedValue({ id: 'm1', projectId: 'p1', userId: 'u2', status: 'ACTIVE' });
      s.notification.notify.mockRejectedValue(new Error('n'));
      await s.svc.removeMember('p1', 'm1', 'o1');
      await flush();
      expect(s.logger.warn).toHaveBeenCalled();
    });
  });

  describe('deleteProject', () => {
    it('403 / 404', async () => {
      const s = setup();
      await expect(s.svc.deleteProject('p1', 'u')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.repo.isOwner.mockResolvedValue(true);
      s.repo.findById.mockResolvedValue(null);
      await expect(s.svc.deleteProject('p1', 'o1')).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    });
    it('cascades deletes in a transaction', async () => {
      const s = setup();
      asOwner(s);
      const tx: Record<string, Record<string, jest.Mock>> = {
        meeting: { findMany: jest.fn().mockResolvedValue([{ id: 'm1' }, { id: 'm2' }]), deleteMany: jest.fn() },
        task: { deleteMany: jest.fn() },
        transcript: { deleteMany: jest.fn() },
        transcriptBlocker: { deleteMany: jest.fn() },
        project: { delete: jest.fn() },
      };
      s.prisma.$transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(tx));
      await expect(s.svc.deleteProject('p1', 'o1')).resolves.toEqual({ id: 'p1', deleted: true });
      expect(tx.task.deleteMany).toHaveBeenCalledTimes(2);
      expect(tx.transcript.deleteMany).toHaveBeenCalledWith({ where: { meetingId: 'm2' } });
      expect(tx.transcriptBlocker.deleteMany).toHaveBeenCalledTimes(3);
      expect(tx.meeting.deleteMany).toHaveBeenCalledWith({ where: { projectId: 'p1' } });
      expect(tx.project.delete).toHaveBeenCalledWith({ where: { id: 'p1' } });
    });
  });

  describe('getProjectMembers', () => {
    it('maps rows and paginates', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue({ id: 'p1' });
      s.repo.isOwner.mockResolvedValue(true);
      s.repo.countMembersByProject.mockResolvedValue(45);
      s.repo.findMembersByProject.mockResolvedValue([
        { id: 'm1', email: 'a', status: 'ACTIVE', userId: 'u1', user: { id: 'u1', email: 'a', name: 'A', role: 'DEVELOPER', secret: 1 } },
        { id: 'm2', email: 'b', status: 'PENDING', userId: null, user: null },
      ]);
      const res = await s.svc.getProjectMembers('p1', 'u', 2, 20);
      expect(s.repo.findMembersByProject).toHaveBeenCalledWith('p1', { skip: 20, take: 20 });
      expect(res.totalPages).toBe(3);
      expect(res.items).toEqual([
        { id: 'm1', email: 'a', status: 'ACTIVE', userId: 'u1', user: { id: 'u1', email: 'a', name: 'A', role: 'DEVELOPER' } },
        { id: 'm2', email: 'b', status: 'PENDING', userId: null, user: null },
      ]);
    });
    it('defaults to totalPages 1 for empty', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue({ id: 'p1' });
      s.repo.isMember.mockResolvedValue(true);
      const res = await s.svc.getProjectMembers('p1', 'u');
      expect(res).toMatchObject({ page: 1, limit: 20, totalPages: 1 });
    });
  });

  describe('getProjectConfig', () => {
    const project = {
      id: 'p1',
      name: 'Proj',
      ownerId: 'o1',
      githubRepoUrl: 'https://github.com/acme/repo/',
      jiraProjectKey: 'KEY',
      jiraLastActivitySyncAt: new Date('2025-01-01'),
    };
    it('builds members, integration flags and counts', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue(project);
      s.repo.isOwner.mockResolvedValue(true);
      s.userRepo.findById.mockResolvedValue({ id: 'o1', name: 'Own', email: 'o@x', role: 'SCRUM_MASTER', githubUsername: ' ' });
      s.repo.findMembersByProject.mockResolvedValue([
        { id: 'm0', userId: 'o1', email: 'o@x', status: 'ACTIVE', user: null },
        { id: 'm1', userId: 'u1', email: 'u1@x', status: 'ACTIVE', user: { name: 'U1', role: 'DEVELOPER', githubUsername: 'gh1' } },
        { id: 'm2', userId: 'u2', email: 'u2@x', status: 'ACTIVE', user: { name: 'U2', role: 'DEVELOPER', githubUsername: null } },
        { id: 'm3', userId: null, email: 'p@x', status: 'PENDING', user: null },
      ]);
      s.prisma.githubAccount.findMany.mockResolvedValue([{ userId: 'o1', username: 'ownergh' }]);
      s.prisma.jiraAccount.findMany.mockResolvedValue([
        { userId: 'u1', accountId: 'acc' },
        { userId: 'u2', accountId: '  ' },
      ]);
      const res = await s.svc.getProjectConfig('p1', 'o1');
      expect(res.project).toEqual({ id: 'p1', name: 'Proj' });
      expect(res.integrations.github).toEqual({
        repoUrl: 'https://github.com/acme/repo/',
        repoName: 'repo',
        organization: 'acme',
      });
      expect(res.integrations.jira).toEqual({ projectKey: 'KEY', lastActivitySyncAt: project.jiraLastActivitySyncAt });
      expect(res.members).toHaveLength(4);
      expect(res.members[0]).toMatchObject({ projectRole: 'owner', githubMapped: true, jiraMapped: false, canAssignTasks: true });
      expect(res.members[1]).toMatchObject({ userId: 'u1', githubMapped: true, jiraMapped: true, canAssignTasks: true });
      expect(res.members[2]).toMatchObject({ githubMapped: false, jiraMapped: false });
      expect(res.members[3]).toMatchObject({ status: 'PENDING', canAssignTasks: false, githubMapped: false, name: null, role: null });
      expect(res.integrationMapping).toMatchObject({ totalActiveMembers: 3, githubMappedCount: 2, jiraMappedCount: 1 });
      expect(s.prisma.githubAccount.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: { in: ['o1', 'u1', 'u2'] } } }),
      );
    });
    it('handles missing owner and missing integration data', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue({ id: 'p1', name: 'P', ownerId: 'o1' });
      s.repo.isMember.mockResolvedValue(true);
      s.userRepo.findById.mockResolvedValue(null);
      s.prisma.githubAccount.findMany.mockResolvedValue([]);
      s.prisma.jiraAccount.findMany.mockResolvedValue([]);
      const res = await s.svc.getProjectConfig('p1', 'u');
      expect(res.members).toEqual([]);
      expect(res.integrations.github).toEqual({ repoUrl: null, repoName: null, organization: null });
      expect(res.integrations.jira).toEqual({ projectKey: null, lastActivitySyncAt: null });
    });
    it('parses non-github and invalid repo URLs', async () => {
      const s = setup();
      s.repo.isOwner.mockResolvedValue(true);
      s.userRepo.findById.mockResolvedValue(null);
      s.prisma.githubAccount.findMany.mockResolvedValue([]);
      s.prisma.jiraAccount.findMany.mockResolvedValue([]);
      s.repo.findById.mockResolvedValue({ id: 'p1', ownerId: 'o1', githubRepoUrl: 'https://gitlab.com/a/b' });
      expect((await s.svc.getProjectConfig('p1', 'u')).integrations.github).toEqual({
        repoUrl: 'https://gitlab.com/a/b',
        repoName: null,
        organization: null,
      });
      s.repo.findById.mockResolvedValue({ id: 'p1', ownerId: 'o1', githubRepoUrl: 'not a url' });
      expect((await s.svc.getProjectConfig('p1', 'u')).integrations.github).toEqual({
        repoUrl: 'not a url',
        repoName: null,
        organization: null,
      });
      s.repo.findById.mockResolvedValue({ id: 'p1', ownerId: 'o1', githubRepoUrl: 'https://github.com' });
      expect((await s.svc.getProjectConfig('p1', 'u')).integrations.github).toEqual({
        repoUrl: null,
        repoName: null,
        organization: null,
      });
    });
  });

  describe('getProjectDashboard', () => {
    const wire = (s: S) => {
      s.repo.findById.mockResolvedValue({ id: 'p1', name: 'Proj', ownerId: 'o1' });
      s.repo.isOwner.mockResolvedValue(true);
      s.prisma.task.groupBy.mockResolvedValue([
        { status: 'APPROVED', _count: { id: 2 } },
        { status: 'REJECTED', _count: { id: 1 } },
        { status: 'SYNCED', _count: { id: 1 } },
        { status: 'EXTRACTED', _count: { id: 3 } },
        { status: 'SENT_TO_DEVELOPER', _count: { id: 1 } },
      ]);
      s.prisma.task.findMany.mockResolvedValue([{ id: 't1' }]);
      s.prisma.task.count.mockResolvedValue(25);
      s.prisma.meeting.findMany.mockResolvedValue([{ id: 'm1' }]);
      s.prisma.meeting.count.mockResolvedValue(3);
      s.prisma.meeting.findFirst.mockResolvedValue(null);
      s.prisma.blocker.findMany.mockResolvedValue([{ id: 'b1' }]);
      s.prisma.blocker.count.mockResolvedValue(2);
      s.prisma.transcriptBlocker.findMany.mockResolvedValue([{ id: 'tb1' }]);
      s.prisma.transcriptBlocker.count.mockResolvedValue(4);
    };
    it('aggregates KPIs, pagination and null insights', async () => {
      const s = setup();
      wire(s);
      const res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.kpis).toEqual({
        totalTasks: 8,
        tasksApproved: 2,
        tasksRejected: 1,
        tasksPending: 4,
        tasksCompleted: 4,
        sprintProgressPercent: 50,
        openBlockersCount: 6,
      });
      expect(res.recentTasks).toMatchObject({ total: 25, page: 1, limit: 10, totalPages: 3 });
      expect(res.recentMeetings.totalPages).toBe(1);
      expect(res.blockers.github.items).toEqual([{ id: 'b1' }]);
      expect(res.blockers.transcript).toMatchObject({ total: 4, limit: 50, totalPages: 1 });
      expect(res.latestMeetingInsights).toBeNull();
      expect(res.taskCountsByStatus.APPROVED).toBe(2);
    });
    it('applies filters and paging', async () => {
      const s = setup();
      wire(s);
      await s.svc.getProjectDashboard('p1', 'u', {
        assigneeId: 'a1',
        status: 'APPROVED',
        fromDate: '2025-01-01',
        toDate: '2025-02-01',
        recentTasksLimit: 5,
        recentTasksPage: 3,
        recentMeetingsLimit: 2,
        recentMeetingsPage: 2,
        blockersLimit: 4,
        blockersPage: 2,
      } as never);
      expect(s.prisma.task.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 10,
          take: 5,
          where: {
            projectId: 'p1',
            assigneeId: 'a1',
            status: 'APPROVED',
            createdAt: { gte: new Date('2025-01-01'), lte: new Date('2025-02-01') },
          },
        }),
      );
      expect(s.prisma.meeting.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 2, take: 2 }));
      expect(s.prisma.blocker.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 4, take: 4 }));
    });
    it('only fromDate or only toDate', async () => {
      const s = setup();
      wire(s);
      await s.svc.getProjectDashboard('p1', 'u', { fromDate: '2025-01-01' } as never);
      expect(s.prisma.task.count.mock.calls[0][0].where.createdAt).toEqual({ gte: new Date('2025-01-01') });
      await s.svc.getProjectDashboard('p1', 'u', { toDate: '2025-01-01' } as never);
      expect(s.prisma.task.count.mock.calls[1][0].where.createdAt).toEqual({ lte: new Date('2025-01-01') });
    });
    it('0% progress with no tasks', async () => {
      const s = setup();
      wire(s);
      s.prisma.task.groupBy.mockResolvedValue([]);
      const res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.kpis.sprintProgressPercent).toBe(0);
    });
    it('normalizes latest meeting insights', async () => {
      const s = setup();
      wire(s);
      s.prisma.meeting.findFirst.mockResolvedValue({
        id: 'm1',
        title: 'Standup',
        createdAt: new Date('2025-01-01'),
        transcripts: [
          {
            id: 'tr1',
            summary: {
              summary: '  Sum ',
              key_decisions: ['a', null, '  ', ' b '],
              meeting_sentiment: ' good ',
              main_topic: ' topic ',
            },
            insights: ['i1', 5, ''],
            suggestedActions: 'nope',
          },
        ],
      });
      const res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.latestMeetingInsights).toEqual({
        meetingId: 'm1',
        meetingTitle: 'Standup',
        meetingCreatedAt: new Date('2025-01-01'),
        transcriptId: 'tr1',
        summary: { summary: 'Sum', key_decisions: ['a', 'b'], meeting_sentiment: 'good', main_topic: 'topic' },
        insights: ['i1', '5'],
        suggestedActions: null,
      });
    });
    it('handles meeting without transcript row and degenerate summaries', async () => {
      const s = setup();
      wire(s);
      s.prisma.meeting.findFirst.mockResolvedValue({ id: 'm1', title: 'T', createdAt: new Date(), transcripts: [] });
      let res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.latestMeetingInsights).toMatchObject({ transcriptId: null, summary: null, insights: null });

      const withSummary = (summary: unknown, insights: unknown = []) =>
        s.prisma.meeting.findFirst.mockResolvedValue({
          id: 'm1',
          title: 'T',
          createdAt: new Date(),
          transcripts: [{ id: 't', summary, insights, suggestedActions: [] }],
        });
      withSummary('string');
      res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.latestMeetingInsights?.summary).toBeNull();
      withSummary({ summary: 5 });
      res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.latestMeetingInsights?.summary).toBeNull();
      withSummary({ key_decisions: ['x'] });
      res = await s.svc.getProjectDashboard('p1', 'u');
      expect(res.latestMeetingInsights?.summary).toEqual({ summary: '', key_decisions: ['x'] });
    });
  });

  describe('getDeveloperDashboard', () => {
    const wire = (s: S) => {
      s.repo.findById.mockResolvedValue({ id: 'p1', name: 'Proj', ownerId: 'o1' });
      s.repo.isMember.mockResolvedValue(true);
      s.prisma.task.groupBy.mockResolvedValue([
        { status: 'APPROVED', _count: { id: 1 } },
        { status: 'EXTRACTED', _count: { id: 3 } },
      ]);
      s.prisma.task.findMany.mockResolvedValue([{ id: 't1' }]);
      s.prisma.task.count.mockResolvedValue(4);
      s.prisma.meeting.findMany.mockResolvedValue([]);
      s.prisma.meeting.count.mockResolvedValue(0);
      s.prisma.meeting.findFirst.mockResolvedValue(null);
      s.prisma.blocker.findMany.mockResolvedValue([
        { id: 'g1', createdAt: new Date('2025-01-01'), message: 'm', type: 'T', pullRequest: null },
      ]);
      s.prisma.transcriptBlocker.findMany.mockResolvedValue([
        { id: 't1', createdAt: new Date('2025-02-01'), message: 'm2', category: 'C', meeting: { id: 'm', title: 'x' } },
      ]);
      s.prisma.blocker.count.mockResolvedValue(1);
      s.prisma.transcriptBlocker.count.mockResolvedValue(1);
    };
    it('returns personal KPIs and blockers sorted newest first', async () => {
      const s = setup();
      wire(s);
      const res = await s.svc.getDeveloperDashboard('p1', 'u1');
      expect(res.kpis).toEqual({ myTasksCount: 4, sprintProgressPercent: 25 });
      expect(res.blockers.total).toBe(2);
      expect(res.blockers.items.map((b) => b.id)).toEqual(['t1', 'g1']);
      expect(res.blockers.items[0]).toMatchObject({ source: 'transcript', category: 'C' });
      expect(res.myTasks).toEqual({ items: [{ id: 't1' }], total: 4, page: 1, limit: 10 });
      expect(s.prisma.task.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { projectId: 'p1', assigneeId: 'u1' }, take: 10 }),
      );
      expect(s.prisma.blocker.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 20 }));
    });
    it('caps blockers limit to 50, applies date filters, 0% with no tasks', async () => {
      const s = setup();
      wire(s);
      s.prisma.task.groupBy.mockResolvedValue([]);
      const res = await s.svc.getDeveloperDashboard('p1', 'u1', {
        blockersLimit: 500,
        recentTasksLimit: 3,
        recentMeetingsLimit: 4,
        fromDate: '2025-01-01',
        toDate: '2025-03-01',
      } as never);
      expect(res.kpis.sprintProgressPercent).toBe(0);
      expect(s.prisma.blocker.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 50 }));
      expect(s.prisma.task.findMany.mock.calls[0][0]).toMatchObject({
        take: 3,
        where: { createdAt: { gte: new Date('2025-01-01'), lte: new Date('2025-03-01') } },
      });
      expect(s.prisma.meeting.findMany.mock.calls[0][0].take).toBe(4);
    });
    it('honours recentTasksPage / recentMeetingsPage / blockersPage', async () => {
      const s = setup();
      wire(s);
      s.prisma.blocker.count.mockResolvedValue(30);
      s.prisma.transcriptBlocker.count.mockResolvedValue(25);
      const res = await s.svc.getDeveloperDashboard('p1', 'u1', {
        recentTasksPage: 3,
        recentTasksLimit: 5,
        recentMeetingsPage: 2,
        recentMeetingsLimit: 4,
        blockersPage: 2,
        blockersLimit: 1,
      } as never);
      expect(s.prisma.task.findMany.mock.calls[0][0]).toMatchObject({ skip: 10, take: 5 });
      expect(s.prisma.meeting.findMany.mock.calls[0][0]).toMatchObject({ skip: 4, take: 4 });
      // each source supplies skip + limit rows so the merged page is correct
      expect(s.prisma.blocker.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 2 }));
      expect(s.prisma.transcriptBlocker.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 2 }));
      // merged order is t1 (newest), g1: page 2 of size 1 is g1
      expect(res.blockers.items.map((b) => b.id)).toEqual(['g1']);
      expect(res.blockers).toMatchObject({ total: 55, page: 2, limit: 1 });
      expect(res.myTasks).toMatchObject({ page: 3, limit: 5 });
      expect(res.recentMeetings).toMatchObject({ page: 2, limit: 4 });
    });
    it('supports a single-sided date filter', async () => {
      const s = setup();
      wire(s);
      await s.svc.getDeveloperDashboard('p1', 'u1', { toDate: '2025-03-01' } as never);
      expect(s.prisma.task.count.mock.calls[0][0].where.createdAt).toEqual({ lte: new Date('2025-03-01') });
      await s.svc.getDeveloperDashboard('p1', 'u1', { fromDate: '2025-03-01' } as never);
      expect(s.prisma.task.count.mock.calls[1][0].where.createdAt).toEqual({ gte: new Date('2025-03-01') });
    });
  });

  describe('getProjectBlockers', () => {
    const wire = (s: S) => {
      s.repo.findById.mockResolvedValue({ id: 'p1' });
      s.repo.isOwner.mockResolvedValue(true);
      s.prisma.blocker.findMany.mockResolvedValue([
        { id: 'g1', createdAt: new Date('2025-01-02'), message: 'a', type: 'T', pullRequest: null },
      ]);
      s.prisma.transcriptBlocker.findMany.mockResolvedValue([
        { id: 't1', createdAt: new Date('2025-01-03'), message: 'b', category: 'C', meeting: null },
        { id: 't2', createdAt: new Date('2025-01-01'), message: 'c', category: 'C', meeting: null },
      ]);
    };
    it('merges, sorts and paginates', async () => {
      const s = setup();
      wire(s);
      const res = await s.svc.getProjectBlockers('p1', 'u');
      expect(res.items.map((i) => i.id)).toEqual(['t1', 'g1', 't2']);
      expect(res).toMatchObject({ total: 3, page: 1, limit: 50, totalPages: 1 });
      const p2 = await s.svc.getProjectBlockers('p1', 'u', { page: 2, limit: 2 } as never);
      expect(p2.items.map((i) => i.id)).toEqual(['t2']);
      expect(p2.totalPages).toBe(2);
    });
    it('filters by source github/transcript', async () => {
      const s = setup();
      wire(s);
      const gh = await s.svc.getProjectBlockers('p1', 'u', { source: 'github' } as never);
      expect(gh.items.map((i) => i.source)).toEqual(['github']);
      expect(s.prisma.transcriptBlocker.findMany).not.toHaveBeenCalled();
      const tr = await s.svc.getProjectBlockers('p1', 'u', { source: 'transcript' } as never);
      expect(tr.items.every((i) => i.source === 'transcript')).toBe(true);
      expect(s.prisma.blocker.findMany).toHaveBeenCalledTimes(1);
    });
    it('applies fromDate and category filters', async () => {
      const s = setup();
      wire(s);
      await s.svc.getProjectBlockers('p1', 'u', { fromDate: '2025-01-01', category: 'RISK' } as never);
      const from = new Date('2025-01-01');
      expect(s.prisma.blocker.findMany.mock.calls[0][0].where).toEqual({ projectId: 'p1', createdAt: { gte: from } });
      expect(s.prisma.transcriptBlocker.findMany.mock.calls[0][0].where).toEqual({
        projectId: 'p1',
        createdAt: { gte: from },
        category: 'RISK',
      });
    });
    it('returns totalPages 1 for empty results', async () => {
      const s = setup();
      wire(s);
      s.prisma.blocker.findMany.mockResolvedValue([]);
      s.prisma.transcriptBlocker.findMany.mockResolvedValue([]);
      const res = await s.svc.getProjectBlockers('p1', 'u');
      expect(res).toMatchObject({ items: [], total: 0, totalPages: 1 });
    });
  });
});
