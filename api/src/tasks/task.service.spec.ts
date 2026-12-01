import { TaskService } from './task.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

const flush = () => new Promise((r) => setImmediate(r));

const SM = { userId: 'sm1', role: 'SCRUM_MASTER' } as never;
const DEV = { userId: 'dev1', role: 'DEVELOPER' } as never;

const mkTask = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  title: 'Title',
  status: 'SENT_TO_DEVELOPER',
  assigneeId: 'dev1',
  projectId: 'p1',
  jiraIssueKey: null,
  project: { id: 'p1', ownerId: 'owner1' },
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-01'),
  ...over,
});

const setup = () => {
  const taskRepo = {
    findByIdWithProject: jest.fn(),
    updateStatus: jest.fn(),
    setJiraSyncLastError: jest.fn().mockResolvedValue(undefined),
    clearAssigneeAndStatus: jest.fn(),
    updateAssigneeAndStatus: jest.fn(),
    delete: jest.fn().mockResolvedValue(undefined),
    findManyWithMeetingAndAssignee: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
  };
  const projectRepo = {
    findById: jest.fn().mockResolvedValue({ id: 'p1' }),
    isOwner: jest.fn().mockResolvedValue(false),
    isMember: jest.fn().mockResolvedValue(false),
    canAssignTasksToUser: jest.fn().mockResolvedValue(true),
  };
  const jiraSyncQueue = { enqueue: jest.fn().mockResolvedValue('job1') };
  const jiraSyncService = { syncTaskToJira: jest.fn().mockResolvedValue(undefined) };
  const jiraIssueService = {
    deleteIssue: jest.fn().mockResolvedValue(undefined),
    getIssueDetails: jest.fn().mockResolvedValue({ key: 'K-1' }),
    getTransitions: jest.fn().mockResolvedValue({ transitions: [{ id: '1' }] }),
    getPriorities: jest.fn().mockResolvedValue({ priorities: [{ id: 'p' }] }),
    getAssignableUsers: jest.fn().mockResolvedValue({ users: [{ id: 'u' }] }),
    getBrowseUrl: jest.fn().mockResolvedValue({ browseUrl: 'http://j/K-1' }),
    updateIssueFields: jest.fn().mockResolvedValue({ ok: true }),
    transitionIssue: jest.fn().mockResolvedValue({ done: true }),
  };
  const jiraContextService = { getBoardContext: jest.fn() };
  const activityLog = { log: jest.fn().mockResolvedValue(undefined) };
  const notification = { notify: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitToProject: jest.fn(), emitToUser: jest.fn() };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const { prisma, service } = createMockPrisma();
  const svc = new TaskService(
    taskRepo as never,
    projectRepo as never,
    jiraSyncQueue as never,
    jiraSyncService as never,
    jiraIssueService as never,
    jiraContextService as never,
    activityLog as never,
    notification as never,
    realtime as never,
    service,
    logger as never,
  );
  return {
    svc, taskRepo, projectRepo, jiraSyncQueue, jiraSyncService, jiraIssueService,
    jiraContextService, activityLog, notification, realtime, logger, prisma,
  };
};

describe('TaskService', () => {
  const originalEnv = process.env.DISABLE_QUEUES;
  afterEach(() => {
    if (originalEnv === undefined) delete process.env.DISABLE_QUEUES;
    else process.env.DISABLE_QUEUES = originalEnv;
  });

  describe('createTask', () => {
    const body = { projectId: 'p1', title: 'T', description: 'D' } as never;

    it('rejects non scrum masters', async () => {
      const s = setup();
      await expect(s.svc.createTask(DEV, body)).rejects.toMatchObject({ errorCode: 'FORBIDDEN', status: 403 });
    });

    it('404s when project is missing', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue(null);
      await expect(s.svc.createTask(SM, body)).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    });

    it('rejects users who are neither owner nor member', async () => {
      const s = setup();
      await expect(s.svc.createTask(SM, body)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('rejects an assignee who cannot be assigned', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.projectRepo.canAssignTasksToUser.mockResolvedValue(false);
      await expect(
        s.svc.createTask(SM, { ...(body as object), assigneeId: 'x' } as never),
      ).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      expect(s.prisma.task.create).not.toHaveBeenCalled();
    });

    it('creates an unassigned task as EXTRACTED without notifications', async () => {
      const s = setup();
      s.projectRepo.isMember.mockResolvedValue(true);
      s.prisma.task.create.mockResolvedValue({ id: 't1' });
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'EXTRACTED', assigneeId: null }));
      const res = await s.svc.createTask(SM, { projectId: 'p1', title: 'T' } as never);
      expect(res.id).toBe('t1');
      expect(s.prisma.task.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          status: 'EXTRACTED', assigneeId: null, description: null, source: 'MANUAL', createdById: 'sm1',
        }),
      });
      expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.created', expect.objectContaining({ assigneeId: null }));
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.created' }));
      expect(s.realtime.emitToUser).not.toHaveBeenCalled();
      expect(s.notification.notify).not.toHaveBeenCalled();
    });

    it('creates an assigned task as SENT_TO_DEVELOPER and notifies the assignee', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.task.create.mockResolvedValue({ id: 't1' });
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      await s.svc.createTask(SM, { ...(body as object), assigneeId: 'dev1' } as never);
      expect(s.prisma.task.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ status: 'SENT_TO_DEVELOPER', assigneeId: 'dev1', description: 'D' }),
      });
      expect(s.realtime.emitToUser).toHaveBeenCalledWith('dev1', 'task.assigned', expect.any(Object));
      expect(s.notification.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'dev1', type: 'task_assigned' }));
    });

    it('throws TASK_NOT_FOUND if the created task cannot be reloaded', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.task.create.mockResolvedValue({ id: 't1' });
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await expect(s.svc.createTask(SM, body)).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
    });

    it('logs but swallows activity-log and notification failures (Error and non-Error)', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.task.create.mockResolvedValue({ id: 't1' });
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.activityLog.log.mockRejectedValue(new Error('boom'));
      s.notification.notify.mockRejectedValue('str');
      await expect(
        s.svc.createTask(SM, { ...(body as object), assigneeId: 'dev1' } as never),
      ).resolves.toBeDefined();
      await flush();
      expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining('task creation: boom'), expect.any(Object));
      expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining('assignment: str'), expect.any(Object));
    });

    it('stringifies non-Error activity failures', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.task.create.mockResolvedValue({ id: 't1' });
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.activityLog.log.mockRejectedValue('nope');
      await s.svc.createTask(SM, body);
      await flush();
      expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining('creation: nope'), expect.any(Object));
    });

    it('logs Error message when notification fails with an Error', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.task.create.mockResolvedValue({ id: 't1' });
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.notification.notify.mockRejectedValue(new Error('smtp'));
      await s.svc.createTask(SM, { ...(body as object), assigneeId: 'dev1' } as never);
      await flush();
      expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining('assignment: smtp'), expect.any(Object));
    });
  });

  describe('updateTaskOutcome', () => {
    it('404s for a missing task', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await expect(s.svc.updateTaskOutcome('t1', 'dev1', {} as never)).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
    });

    it('rejects non-assignees', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      await expect(s.svc.updateTaskOutcome('t1', 'other', {} as never)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('returns the task untouched when nothing to do (empty title counts as no draft)', async () => {
      const s = setup();
      const task = mkTask();
      s.taskRepo.findByIdWithProject.mockResolvedValue(task);
      await expect(s.svc.updateTaskOutcome('t1', 'dev1', { title: '' } as never)).resolves.toBe(task);
      expect(s.prisma.task.update).not.toHaveBeenCalled();
    });

    describe('approve', () => {
      const approve = (extra: object = {}) => ({ status: 'APPROVED', ...extra }) as never;

      it('rejects invalid transitions', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'EXTRACTED' }));
        await expect(s.svc.updateTaskOutcome('t1', 'dev1', approve())).rejects.toMatchObject({
          errorCode: 'INVALID_STATE', status: 400,
        });
      });

      it('applies the final draft, stores transition id, enqueues Jira, notifies owner', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({
          id: 't1', title: 'New', status: 'APPROVED', assigneeId: 'dev1', jiraIssueKey: null,
        });
        const res = await s.svc.updateTaskOutcome(
          't1', 'dev1',
          approve({ title: '  New  ', description: null, jiraTransitionId: ' 31 ' }),
        );
        // Draft, transition id and status land in one atomic write.
        expect(s.prisma.task.update).toHaveBeenCalledTimes(1);
        expect(s.prisma.task.update).toHaveBeenCalledWith({
          where: { id: 't1' },
          data: { title: 'New', description: null, jiraProposalTransitionId: '31', status: 'APPROVED' },
        });
        expect(s.taskRepo.updateStatus).not.toHaveBeenCalled();
        expect(s.jiraSyncQueue.enqueue).toHaveBeenCalledWith('t1');
        expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.updated', expect.objectContaining({ status: 'APPROVED' }));
        expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.approved' }));
        expect(s.notification.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner1', type: 'task_approved' }));
        expect(res).toEqual(expect.objectContaining({ id: 't1' }));
      });

      it('returns approvedTask when reload yields null and writes status only without draft', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject
          .mockResolvedValueOnce(mkTask())
          .mockResolvedValueOnce(null);
        const approved = { id: 't1', title: 'Title', status: 'APPROVED', assigneeId: null, jiraIssueKey: null, updatedAt: new Date() };
        s.prisma.task.update.mockResolvedValue(approved);
        const res = await s.svc.updateTaskOutcome('t1', 'dev1', approve());
        expect(s.prisma.task.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { status: 'APPROVED' } });
        expect(res).toBe(approved);
      });

      it('does not touch the draft or transition id when already synced to Jira, and skips enqueue', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ jiraIssueKey: 'K-1', project: { ownerId: 'dev1' } }));
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Title', status: 'APPROVED', jiraIssueKey: 'K-1' });
        await s.svc.updateTaskOutcome('t1', 'dev1', approve({ title: 'X', description: 'Y', jiraTransitionId: '5' }));
        expect(s.prisma.task.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { status: 'APPROVED' } });
        expect(s.jiraSyncQueue.enqueue).not.toHaveBeenCalled();
        expect(s.notification.notify).not.toHaveBeenCalled(); // owner is the actor
      });

      it('only applies description when title is blank', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ project: { ownerId: null } }));
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Title', status: 'APPROVED', jiraIssueKey: null });
        await s.svc.updateTaskOutcome('t1', 'dev1', approve({ title: '   ', description: 'desc', jiraTransitionId: '  ' }));
        expect(s.prisma.task.update).toHaveBeenCalledTimes(1);
        expect(s.prisma.task.update).toHaveBeenCalledWith({
          where: { id: 't1' }, data: { description: 'desc', status: 'APPROVED' },
        });
        expect(s.notification.notify).not.toHaveBeenCalled();
      });

      it('requires an effective title', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ title: '  ' }));
        await expect(s.svc.updateTaskOutcome('t1', 'dev1', approve())).rejects.toMatchObject({
          errorCode: 'VALIDATION_ERROR',
        });
        expect(s.prisma.task.update).not.toHaveBeenCalled();
      });

      it('runs Jira sync inline when DISABLE_QUEUES=true', async () => {
        const s = setup();
        process.env.DISABLE_QUEUES = 'true';
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Title', status: 'APPROVED', jiraIssueKey: null });
        await s.svc.updateTaskOutcome('t1', 'dev1', approve());
        expect(s.jiraSyncService.syncTaskToJira).toHaveBeenCalledWith('t1');
        expect(s.jiraSyncQueue.enqueue).not.toHaveBeenCalled();
      });

      it('records the sync error when enqueue fails (Error and non-Error) and still succeeds', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Title', status: 'APPROVED', jiraIssueKey: null });
        s.jiraSyncQueue.enqueue.mockRejectedValueOnce(new Error('redis'));
        await s.svc.updateTaskOutcome('t1', 'dev1', approve());
        expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', 'Failed to enqueue Jira sync: redis');
        s.jiraSyncQueue.enqueue.mockRejectedValueOnce('weird');
        await s.svc.updateTaskOutcome('t1', 'dev1', approve());
        expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', 'Failed to enqueue Jira sync: weird');
      });

      it('logs failures of activity log and owner notification', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Title', status: 'APPROVED', jiraIssueKey: 'K' });
        s.activityLog.log.mockRejectedValueOnce(new Error('a')).mockRejectedValueOnce('a2');
        s.notification.notify.mockRejectedValueOnce(new Error('n')).mockRejectedValueOnce('n2');
        await s.svc.updateTaskOutcome('t1', 'dev1', approve());
        await s.svc.updateTaskOutcome('t1', 'dev1', approve());
        await flush();
        const msgs = s.logger.error.mock.calls.map((c) => c[0]).join('\n');
        expect(msgs).toContain('approval: a');
        expect(msgs).toContain('approval: a2');
        expect(msgs).toContain('approval: n');
        expect(msgs).toContain('approval: n2');
      });
    });

    describe('reject', () => {
      const reject = { status: 'REJECTED' } as never;

      it('rejects invalid transitions', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
        await expect(s.svc.updateTaskOutcome('t1', 'dev1', reject)).rejects.toMatchObject({ errorCode: 'INVALID_STATE' });
      });

      it('declines, emits, logs and notifies the owner', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        const result = { id: 't1', title: 'Title', status: 'REJECTED', assigneeId: 'dev1' };
        s.taskRepo.updateStatus.mockResolvedValue(result);
        await expect(s.svc.updateTaskOutcome('t1', 'dev1', reject)).resolves.toBe(result);
        expect(s.taskRepo.updateStatus).toHaveBeenCalledWith('t1', 'REJECTED');
        expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.updated', expect.objectContaining({ status: 'REJECTED' }));
        expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.declined' }));
        expect(s.notification.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner1', type: 'task_declined' }));
      });

      it('does not notify when the actor is the owner; logs failures', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ project: { ownerId: 'dev1' } }));
        s.taskRepo.updateStatus.mockResolvedValue({ id: 't1', status: 'REJECTED', assigneeId: null });
        s.activityLog.log.mockRejectedValue(new Error('x'));
        await s.svc.updateTaskOutcome('t1', 'dev1', reject);
        await flush();
        expect(s.notification.notify).not.toHaveBeenCalled();
        expect(s.logger.error).toHaveBeenCalledWith(expect.stringContaining('decline: x'), expect.any(Object));
      });

      it('logs notification failures', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.taskRepo.updateStatus.mockResolvedValue({ id: 't1', status: 'REJECTED' });
        s.activityLog.log.mockRejectedValue('s');
        s.notification.notify.mockRejectedValueOnce(new Error('n')).mockRejectedValueOnce('m');
        await s.svc.updateTaskOutcome('t1', 'dev1', reject);
        await s.svc.updateTaskOutcome('t1', 'dev1', reject);
        await flush();
        const msgs = s.logger.error.mock.calls.map((c) => c[0]).join('\n');
        expect(msgs).toContain('decline: n');
        expect(msgs).toContain('decline: m');
        expect(msgs).toContain('decline: s');
      });
    });

    describe('draft only', () => {
      it('rejects when status is not SENT_TO_DEVELOPER', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
        await expect(s.svc.updateTaskOutcome('t1', 'dev1', { title: 'x' } as never)).rejects.toMatchObject({ errorCode: 'INVALID_STATE' });
      });

      it('rejects when already synced to Jira', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ jiraIssueKey: 'K-1' }));
        await expect(s.svc.updateTaskOutcome('t1', 'dev1', { title: 'x' } as never)).rejects.toMatchObject({ errorCode: 'INVALID_STATE' });
      });

      it('updates title and description, emits and logs', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'N', status: 'SENT_TO_DEVELOPER', assigneeId: 'dev1' });
        const res = await s.svc.updateTaskOutcome('t1', 'dev1', { title: ' N ', description: 'd' } as never);
        expect(s.prisma.task.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { title: 'N', description: 'd' } });
        expect(res).toEqual(expect.objectContaining({ title: 'N' }));
        expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.updated', expect.objectContaining({ title: 'N' }));
        expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.draft.updated' }));
      });

      it('supports description-only updates, null assignee, and logs activity failure', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'T', status: 'SENT_TO_DEVELOPER', assigneeId: null, updatedAt: new Date() });
        s.activityLog.log.mockRejectedValueOnce(new Error('e')).mockRejectedValueOnce('f');
        await s.svc.updateTaskOutcome('t1', 'dev1', { description: 'only' } as never);
        await s.svc.updateTaskOutcome('t1', 'dev1', { description: 'only' } as never);
        await flush();
        expect(s.prisma.task.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { description: 'only' } });
        expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.updated', expect.objectContaining({ assigneeId: null }));
        const msgs = s.logger.error.mock.calls.map((c) => c[0]).join('\n');
        expect(msgs).toContain('draft update: e');
        expect(msgs).toContain('draft update: f');
      });

      it('handles title-only with undefined description spread', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
        s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Z', status: 'SENT_TO_DEVELOPER' });
        await s.svc.updateTaskOutcome('t1', 'dev1', { title: 'Z' } as never);
        expect(s.prisma.task.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { title: 'Z' } });
      });
    });

    it('returns the task when status is something other than APPROVED/REJECTED but a draft is present on the status path', async () => {
      // status is ignored if not APPROVED/REJECTED, so draft path is used
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.prisma.task.update.mockResolvedValue({ id: 't1', title: 'Q', status: 'SENT_TO_DEVELOPER' });
      await s.svc.updateTaskOutcome('t1', 'dev1', { status: 'WHATEVER', title: 'Q' } as never);
      expect(s.prisma.task.update).toHaveBeenCalled();
    });
  });

  describe('retryJiraSync', () => {
    it('404s for a missing task', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await expect(s.svc.retryJiraSync('t1', SM)).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
    });

    it('forbids non-owner non-SM', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
      await expect(s.svc.retryJiraSync('t1', DEV)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('409s when already synced', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED', jiraIssueKey: 'K' }));
      await expect(s.svc.retryJiraSync('t1', SM)).rejects.toMatchObject({ status: 409, errorCode: 'CONFLICT' });
    });

    it('requires APPROVED status', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      await expect(s.svc.retryJiraSync('t1', SM)).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR', status: 400 });
    });

    it('allows the owner (non SM) and enqueues via the queue', async () => {
      delete process.env.DISABLE_QUEUES;
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
      await expect(s.svc.retryJiraSync('t1', DEV)).resolves.toEqual({ enqueued: true });
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', null);
      expect(s.jiraSyncQueue.enqueue).toHaveBeenCalledWith('t1');
      expect(s.jiraSyncService.syncTaskToJira).not.toHaveBeenCalled();
    });

    it('syncs inline when DISABLE_QUEUES=true', async () => {
      process.env.DISABLE_QUEUES = 'true';
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
      await expect(s.svc.retryJiraSync('t1', SM)).resolves.toEqual({ enqueued: true });
      expect(s.jiraSyncService.syncTaskToJira).toHaveBeenCalledWith('t1');
      expect(s.jiraSyncQueue.enqueue).not.toHaveBeenCalled();
    });

    it('records the error and rethrows when enqueue fails', async () => {
      delete process.env.DISABLE_QUEUES;
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
      const err = new Error('redis down');
      s.jiraSyncQueue.enqueue.mockRejectedValue(err);
      await expect(s.svc.retryJiraSync('t1', SM)).rejects.toBe(err);
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenLastCalledWith('t1', 'Failed to enqueue Jira sync: redis down');
      s.jiraSyncQueue.enqueue.mockRejectedValue('str');
      await expect(s.svc.retryJiraSync('t1', SM)).rejects.toBe('str');
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenLastCalledWith('t1', 'Failed to enqueue Jira sync: str');
    });
  });

  describe('reassignTask', () => {
    it('404s for a missing task', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await expect(s.svc.reassignTask('t1', SM, 'x')).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
    });

    it('forbids a non-SM non-assignee', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      await expect(s.svc.reassignTask('t1', { userId: 'zz', role: 'DEVELOPER' } as never, 'x')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it.each([null, undefined, ''])('unassigns when assigneeId is %p', async (val) => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.taskRepo.clearAssigneeAndStatus.mockResolvedValue({ id: 't1', status: 'EXTRACTED' });
      const res = await s.svc.reassignTask('t1', DEV, val as never);
      expect(res).toEqual({ id: 't1', status: 'EXTRACTED' });
      expect(s.taskRepo.clearAssigneeAndStatus).toHaveBeenCalledWith('t1', 'EXTRACTED');
      expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.updated', expect.objectContaining({ assigneeId: null }));
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.unassigned' }));
    });

    it('rejects unassign from an invalid state and logs unassign activity failures', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'APPROVED' }));
      await expect(s.svc.reassignTask('t1', SM, null)).rejects.toMatchObject({ errorCode: 'INVALID_STATE' });

      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.taskRepo.clearAssigneeAndStatus.mockResolvedValue({ id: 't1', status: 'EXTRACTED' });
      s.activityLog.log.mockRejectedValueOnce(new Error('e')).mockRejectedValueOnce('s');
      await s.svc.reassignTask('t1', SM, null);
      await s.svc.reassignTask('t1', SM, null);
      await flush();
      const msgs = s.logger.error.mock.calls.map((c) => c[0]).join('\n');
      expect(msgs).toContain('unassignment: e');
      expect(msgs).toContain('unassignment: s');
    });

    it('rejects assignment from an invalid state', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'SYNCED' }));
      await expect(s.svc.reassignTask('t1', SM, 'u2')).rejects.toMatchObject({ errorCode: 'INVALID_STATE' });
    });

    it('rejects assignees that are not eligible', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'EXTRACTED', assigneeId: null }));
      s.projectRepo.canAssignTasksToUser.mockResolvedValue(false);
      await expect(s.svc.reassignTask('t1', SM, 'u2')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      expect(s.taskRepo.updateAssigneeAndStatus).not.toHaveBeenCalled();
    });

    it('assigns, emits to project and user, logs and notifies', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'EXTRACTED', assigneeId: null }));
      s.taskRepo.updateAssigneeAndStatus.mockResolvedValue({ id: 't1', status: 'SENT_TO_DEVELOPER', assigneeId: null });
      const res = await s.svc.reassignTask('t1', SM, 'u2');
      expect(res.status).toBe('SENT_TO_DEVELOPER');
      expect(s.taskRepo.updateAssigneeAndStatus).toHaveBeenCalledWith('t1', 'u2', 'SENT_TO_DEVELOPER');
      expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.updated', expect.objectContaining({ assigneeId: 'u2' }));
      expect(s.realtime.emitToUser).toHaveBeenCalledWith('u2', 'task.assigned', expect.any(Object));
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.assigned' }));
      expect(s.notification.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u2', type: 'task_assigned' }));
    });

    it('allows direct reassignment while SENT_TO_DEVELOPER', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.taskRepo.updateAssigneeAndStatus.mockResolvedValue({ id: 't1', status: 'SENT_TO_DEVELOPER', assigneeId: 'u2' });
      const res = await s.svc.reassignTask('t1', DEV, 'u2');
      expect(res.assigneeId).toBe('u2');
      expect(s.taskRepo.updateAssigneeAndStatus).toHaveBeenCalledWith('t1', 'u2', 'SENT_TO_DEVELOPER');
    });

    it('still rejects assigning from APPROVED / REJECTED / SYNCED', async () => {
      for (const status of ['APPROVED', 'REJECTED', 'SYNCED']) {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status }));
        await expect(s.svc.reassignTask('t1', SM, 'u2')).rejects.toMatchObject({ errorCode: 'INVALID_STATE' });
      }
    });

    it('logs assign side-effect failures', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ status: 'EXTRACTED' }));
      s.taskRepo.updateAssigneeAndStatus.mockResolvedValue({ id: 't1', status: 'SENT_TO_DEVELOPER', assigneeId: 'u2' });
      s.activityLog.log.mockRejectedValueOnce(new Error('a')).mockRejectedValueOnce('b');
      s.notification.notify.mockRejectedValueOnce(new Error('n')).mockRejectedValueOnce('m');
      await s.svc.reassignTask('t1', DEV, 'u2');
      await s.svc.reassignTask('t1', DEV, 'u2');
      await flush();
      const msgs = s.logger.error.mock.calls.map((c) => c[0]).join('\n');
      for (const m of ['assignment: a', 'assignment: b', 'assignment: n', 'assignment: m']) expect(msgs).toContain(m);
    });
  });

  describe('deleteTask', () => {
    it('404s for a missing task', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await expect(s.svc.deleteTask('t1', SM)).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
    });

    it('forbids non-SM and SM outside the project', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.projectRepo.isOwner.mockResolvedValue(true);
      await expect(s.svc.deleteTask('t1', DEV)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.projectRepo.isOwner.mockResolvedValue(false);
      await expect(s.svc.deleteTask('t1', SM)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      expect(s.taskRepo.delete).not.toHaveBeenCalled();
    });

    it('deletes a local task without calling Jira', async () => {
      const s = setup();
      s.projectRepo.isMember.mockResolvedValue(true);
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ jiraIssueKey: '  ' }));
      await expect(s.svc.deleteTask('t1', SM)).resolves.toEqual({ id: 't1', deleted: true });
      expect(s.jiraIssueService.deleteIssue).not.toHaveBeenCalled();
      expect(s.taskRepo.delete).toHaveBeenCalledWith('t1');
      expect(s.realtime.emitToProject).toHaveBeenCalledWith('p1', 'task.deleted', { taskId: 't1', projectId: 'p1' });
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.deleted' }));
    });

    it('deletes the Jira issue first and aborts if that fails', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ jiraIssueKey: 'K-1' }));
      await s.svc.deleteTask('t1', SM);
      expect(s.jiraIssueService.deleteIssue).toHaveBeenCalledWith('p1', 'K-1', 'sm1');

      s.taskRepo.delete.mockClear();
      s.jiraIssueService.deleteIssue.mockRejectedValue(new Error('jira'));
      await expect(s.svc.deleteTask('t1', SM)).rejects.toThrow('jira');
      expect(s.taskRepo.delete).not.toHaveBeenCalled();
    });

    it('warns when activity logging fails', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      s.activityLog.log.mockRejectedValue(new Error('x'));
      await s.svc.deleteTask('t1', SM);
      await flush();
      expect(s.logger.warn).toHaveBeenCalled();
    });
  });

  describe('Jira read/write helpers', () => {
    const access = (s: ReturnType<typeof setup>, task: object | null) => {
      s.taskRepo.findByIdWithProject.mockResolvedValue(task);
      s.projectRepo.isMember.mockResolvedValue(true);
    };
    const methods: [string, (s: ReturnType<typeof setup>) => Promise<unknown>][] = [
      ['getJiraIssueDetailsForTask', (s) => s.svc.getJiraIssueDetailsForTask('t1', 'u1')],
      ['getJiraOverviewForTask', (s) => s.svc.getJiraOverviewForTask('t1', 'u1')],
      ['updateJiraIssueForTask', (s) => s.svc.updateJiraIssueForTask('t1', 'u1', {})],
      ['getProposedJiraTransitionsForTask', (s) => s.svc.getProposedJiraTransitionsForTask('t1', 'u1')],
      ['getJiraTransitionsForTask', (s) => s.svc.getJiraTransitionsForTask('t1', 'u1')],
      ['transitionJiraIssueForTask', (s) => s.svc.transitionJiraIssueForTask('t1', 'u1', 'x')],
    ];

    describe.each(methods)('%s guards', (_n, call) => {
      it('404s when the task is missing', async () => {
        const s = setup();
        access(s, null);
        await expect(call(s)).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
      });
      it('forbids users without project access', async () => {
        const s = setup();
        s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ assigneeId: 'other' }));
        await expect(call(s)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      });
      it('validates that the task has a Jira key', async () => {
        const s = setup();
        access(s, mkTask({ jiraIssueKey: null, jiraProposalIssueKey: null }));
        await expect(call(s)).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR', status: 400 });
      });
    });

    it('allows access to the assignee and the owner', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask({ jiraIssueKey: 'K-1', assigneeId: 'u1' }));
      await expect(s.svc.getJiraIssueDetailsForTask('t1', 'u1')).resolves.toEqual({ key: 'K-1' });
      s.projectRepo.isOwner.mockResolvedValue(true);
      await expect(s.svc.getJiraIssueDetailsForTask('t1', 'u2')).resolves.toBeDefined();
    });

    it('getJiraIssueDetailsForTask passes project, key and user', async () => {
      const s = setup();
      access(s, mkTask({ jiraIssueKey: 'K-1' }));
      await s.svc.getJiraIssueDetailsForTask('t1', 'u1');
      expect(s.jiraIssueService.getIssueDetails).toHaveBeenCalledWith('p1', 'K-1', 'u1');
    });

    it('getJiraOverviewForTask aggregates Jira data with uppercased key', async () => {
      const s = setup();
      access(s, mkTask({ jiraIssueKey: ' k-1 ' }));
      const res = await s.svc.getJiraOverviewForTask('t1', 'u1');
      expect(s.jiraIssueService.getIssueDetails).toHaveBeenCalledWith('p1', 'K-1', 'u1');
      expect(res).toEqual({
        issue: { key: 'K-1' },
        transitions: [{ id: '1' }],
        priorities: [{ id: 'p' }],
        assignableUsers: [{ id: 'u' }],
        browseUrl: 'http://j/K-1',
      });
    });

    it('getJiraOverviewForTask defaults missing lists to []', async () => {
      const s = setup();
      access(s, mkTask({ jiraIssueKey: 'K-1' }));
      s.jiraIssueService.getTransitions.mockResolvedValue({});
      s.jiraIssueService.getPriorities.mockResolvedValue({});
      s.jiraIssueService.getAssignableUsers.mockResolvedValue({});
      const res = await s.svc.getJiraOverviewForTask('t1', 'u1');
      expect(res).toMatchObject({ transitions: [], priorities: [], assignableUsers: [] });
    });

    it('updateJiraIssueForTask forwards the patch', async () => {
      const s = setup();
      access(s, mkTask({ jiraIssueKey: 'k-9' }));
      const patch = { summary: 'S' };
      await expect(s.svc.updateJiraIssueForTask('t1', 'u1', patch)).resolves.toEqual({ ok: true });
      expect(s.jiraIssueService.updateIssueFields).toHaveBeenCalledWith('p1', 'K-9', 'u1', patch);
    });

    it('getProposedJiraTransitionsForTask merges proposal fields with transitions', async () => {
      const s = setup();
      access(s, mkTask({
        jiraProposalIssueKey: ' k-2 ', jiraProposalAction: 'MOVE',
        jiraProposalTargetStatus: 'Done', jiraProposalTransitionId: '7',
      }));
      const res = await s.svc.getProposedJiraTransitionsForTask('t1', 'u1');
      expect(s.jiraIssueService.getTransitions).toHaveBeenCalledWith('p1', 'k-2', 'u1');
      expect(res).toEqual({
        issueKey: 'K-2', jiraProposalAction: 'MOVE', jiraProposalTargetStatus: 'Done',
        jiraProposalTransitionId: '7', transitions: [{ id: '1' }],
      });
    });

    it('getJiraTransitionsForTask and transitionJiraIssueForTask delegate', async () => {
      const s = setup();
      access(s, mkTask({ jiraIssueKey: 'K-1' }));
      await expect(s.svc.getJiraTransitionsForTask('t1', 'u1')).resolves.toEqual({ transitions: [{ id: '1' }] });
      expect(s.jiraIssueService.getTransitions).toHaveBeenCalledWith('p1', 'K-1', 'u1');
      await expect(s.svc.transitionJiraIssueForTask('t1', 'u1', 'tr')).resolves.toEqual({ done: true });
      expect(s.jiraIssueService.transitionIssue).toHaveBeenCalledWith('p1', 'K-1', 'tr', 'u1');
    });
  });

  describe('importJiraIssuesToTasks', () => {
    it('forbids non scrum masters and SMs outside the project', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      await expect(s.svc.importJiraIssuesToTasks('p1', DEV)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      s.projectRepo.isOwner.mockResolvedValue(false);
      await expect(s.svc.importJiraIssuesToTasks('p1', SM)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('upserts issues, skipping blank keys and resolving assignees', async () => {
      const s = setup();
      s.projectRepo.isMember.mockResolvedValue(true);
      s.jiraContextService.getBoardContext.mockResolvedValue({
        tasks: [
          { task_id: ' K-1 ', title: ' One ', assigneeAccountId: ' acc ' },
          { task_id: '  ' },
          { title: 'no id' },
          { task_id: 'K-2', title: '  ' },
          { task_id: 'K-3', assigneeAccountId: 'ghost' },
        ],
      });
      s.prisma.jiraAccount.findFirst
        .mockResolvedValueOnce({ userId: 'u9' })
        .mockResolvedValueOnce(null);
      const res = await s.svc.importJiraIssuesToTasks('p1', SM);
      expect(res).toEqual({ imported: 5, upserted: 3 });
      expect(s.prisma.jiraAccount.findFirst).toHaveBeenCalledTimes(2);
      expect(s.prisma.jiraAccount.findFirst).toHaveBeenCalledWith({ where: { accountId: 'acc' }, select: { userId: true } });
      expect(s.prisma.task.upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({
        where: { projectId_jiraIssueKey: { projectId: 'p1', jiraIssueKey: 'K-1' } },
        update: expect.objectContaining({ title: 'One', assigneeId: 'u9', status: 'SYNCED', source: 'JIRA_IMPORT' }),
        create: expect.objectContaining({ createdById: 'sm1', assigneeId: 'u9', title: 'One' }),
      }));
      expect(s.prisma.task.upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({
        update: expect.objectContaining({ title: 'K-2', assigneeId: null }),
      }));
      expect(s.prisma.task.upsert).toHaveBeenNthCalledWith(3, expect.objectContaining({
        update: expect.objectContaining({ assigneeId: null }),
      }));
    });

    it('handles a context without tasks', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.jiraContextService.getBoardContext.mockResolvedValue({});
      await expect(s.svc.importJiraIssuesToTasks('p1', SM)).resolves.toEqual({ imported: 0, upserted: 0 });
    });
  });

  describe('getById', () => {
    it('404s when missing', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await expect(s.svc.getById('t1', 'u1')).rejects.toMatchObject({ errorCode: 'TASK_NOT_FOUND' });
    });
    it('forbids outsiders', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(mkTask());
      await expect(s.svc.getById('t1', 'u1')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
    it.each([['owner'], ['member'], ['assignee']])('allows the %s', async (who) => {
      const s = setup();
      const task = mkTask();
      s.taskRepo.findByIdWithProject.mockResolvedValue(task);
      if (who === 'owner') s.projectRepo.isOwner.mockResolvedValue(true);
      if (who === 'member') s.projectRepo.isMember.mockResolvedValue(true);
      await expect(s.svc.getById('t1', who === 'assignee' ? 'dev1' : 'u1')).resolves.toBe(task);
    });
  });

  describe('getTasks', () => {
    it('requires at least one filter', async () => {
      const s = setup();
      await expect(s.svc.getTasks('u1', {})).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
    });

    it("requires a scope when filtering by another user's assigneeId", async () => {
      const s = setup();
      await expect(s.svc.getTasks('u1', { assigneeId: 'u2' })).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
    });

    it('allows assigneeId equal to the current user without scope and applies defaults', async () => {
      const s = setup();
      s.taskRepo.count.mockResolvedValue(0);
      const res = await s.svc.getTasks('u1', { assigneeId: 'u1' });
      expect(s.taskRepo.findManyWithMeetingAndAssignee).toHaveBeenCalledWith({ assigneeId: 'u1' }, { skip: 0, take: 20 });
      expect(res).toEqual({ items: [], total: 0, page: 1, limit: 20, totalPages: 1 });
    });

    it('forbids project access for outsiders', async () => {
      const s = setup();
      await expect(s.svc.getTasks('u1', { projectId: 'p1' })).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('404s for unknown meetings and forbids outsiders of the meeting project', async () => {
      const s = setup();
      s.prisma.meeting.findUnique.mockResolvedValue(null);
      await expect(s.svc.getTasks('u1', { meetingId: 'm1' })).rejects.toMatchObject({ errorCode: 'MEETING_NOT_FOUND' });
      s.prisma.meeting.findUnique.mockResolvedValue({ projectId: 'p1' });
      await expect(s.svc.getTasks('u1', { meetingId: 'm1' })).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });

    it('builds all filters, paginates and computes totals', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.meeting.findUnique.mockResolvedValue({ projectId: 'p1' });
      s.taskRepo.findManyWithMeetingAndAssignee.mockResolvedValue([{ id: 'a' }]);
      s.taskRepo.count.mockResolvedValue(45);
      const res = await s.svc.getTasks('u1', {
        projectId: 'p1', meetingId: 'm1', assigneeId: 'u2', status: 'APPROVED' as never, page: 3, limit: 10,
      });
      const filters = { projectId: 'p1', meetingId: 'm1', assigneeId: 'u2', status: 'APPROVED' };
      expect(s.taskRepo.findManyWithMeetingAndAssignee).toHaveBeenCalledWith(filters, { skip: 20, take: 10 });
      expect(s.taskRepo.count).toHaveBeenCalledWith(filters);
      expect(res).toEqual({ items: [{ id: 'a' }], total: 45, page: 3, limit: 10, totalPages: 5 });
    });
  });

  describe('getMyTasksGrouped', () => {
    it('splits into active (newest created first) and completed (newest updated first)', async () => {
      const s = setup();
      const d = (n: number) => new Date(2024, 0, n);
      s.taskRepo.findManyWithMeetingAndAssignee.mockResolvedValue([
        { id: 'a1', status: 'EXTRACTED', createdAt: d(1), updatedAt: d(9) },
        { id: 'a2', status: 'SENT_TO_DEVELOPER', createdAt: d(5), updatedAt: d(1) },
        { id: 'c1', status: 'APPROVED', createdAt: d(1), updatedAt: d(2) },
        { id: 'c2', status: 'REJECTED', createdAt: d(1), updatedAt: d(8) },
        { id: 'c3', status: 'SYNCED', createdAt: d(1), updatedAt: d(4) },
      ]);
      const res = await s.svc.getMyTasksGrouped('u1');
      expect(s.taskRepo.findManyWithMeetingAndAssignee).toHaveBeenCalledWith({ assigneeId: 'u1' }, { take: 200 });
      expect(res.active.map((t) => t.id)).toEqual(['a2', 'a1']);
      expect(res.completed.map((t) => t.id)).toEqual(['c2', 'c3', 'c1']);
    });
  });
});
