import { JiraProposalAction, MeetingStatus, Role, TaskStatus } from '@prisma/client';
import { MeetingProcessingService } from './meeting-processing.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

describe('MeetingProcessingService', () => {
  const flush = () => new Promise((r) => setImmediate(r));

  const setup = (meeting: Record<string, unknown> | null = { id: 'm1', projectId: 'p1', status: MeetingStatus.PROCESSING, audioPublicId: null }) => {
    const { prisma, service } = createMockPrisma();
    const tx = {
      meeting: { findUnique: jest.fn().mockResolvedValue({ projectId: 'p1', createdById: 'creator' }), update: jest.fn() },
      transcript: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 't1' }) },
      task: { createMany: jest.fn() },
      transcriptBlocker: { createMany: jest.fn() },
    };
    prisma.$transaction.mockImplementation(async (cb: (t: unknown) => unknown) => cb(tx));
    prisma.meeting.findUnique.mockResolvedValue(meeting);
    prisma.meeting.update.mockResolvedValue({});
    prisma.task.findMany.mockResolvedValue([]);
    prisma.project.findUnique.mockResolvedValue({ ownerId: 'owner' });
    prisma.projectMember.findMany.mockResolvedValue([]);
    const cloudinary = { deleteByPublicId: jest.fn().mockResolvedValue(undefined) };
    const activityLog = { log: jest.fn().mockResolvedValue(undefined) };
    const notification = { notify: jest.fn().mockResolvedValue(undefined) };
    const projectRepo = {
      canAssignTasksToUser: jest.fn().mockResolvedValue(true),
      findMembersByProject: jest.fn().mockResolvedValue([]),
    };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const svc = new MeetingProcessingService(
      service,
      cloudinary as never,
      activityLog as never,
      notification as never,
      projectRepo as never,
      logger as never,
    );
    return { svc, prisma, tx, cloudinary, activityLog, notification, projectRepo, logger };
  };

  const ok = (extra: Record<string, unknown> = {}) => ({ status: 'success', transcript: 'hello', ...extra }) as never;

  describe('early exits', () => {
    it('throws for unknown meeting', async () => {
      const s = setup(null);
      await expect(s.svc.handleWorkerResult('m1', ok())).rejects.toThrow('Meeting not found');
    });

    it('skips already processed meetings', async () => {
      const s = setup({ id: 'm1', projectId: 'p1', status: MeetingStatus.TASKS_EXTRACTED });
      await s.svc.handleWorkerResult('m1', ok());
      expect(s.prisma.meeting.update).not.toHaveBeenCalled();
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      [{ status: 'failed', error: '  engine down  ' }, 'engine down'],
      [{ status: 'success', error: 'oops' }, 'oops'],
      [{ status: 'failed' }, 'AI engine reported failure'],
      [{ status: 'failed', error: '   ' }, 'AI engine reported failure'],
      [{ status: 'failed', error: 42 }, 'AI engine reported failure'],
    ])('marks FAILED for payload %j', async (payload, reason) => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', payload as never);
      expect(s.prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: 'm1' },
        data: { status: MeetingStatus.FAILED, lastProcessingError: reason },
      });
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('truncates long failure reasons to 8000', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', { status: 'failed', error: 'x'.repeat(9000) } as never);
      expect(s.prisma.meeting.update.mock.calls[0][0].data.lastProcessingError).toHaveLength(8000);
    });

    it('marks FAILED when transcript is missing', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', { status: 'success' } as never);
      expect(s.prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: 'm1' },
        data: { status: MeetingStatus.FAILED, lastProcessingError: 'Invalid worker payload: missing transcript string' },
      });
    });
  });

  describe('persistence', () => {
    it('saves transcript with version, summary, insights, suggested actions, and finalizes status', async () => {
      const s = setup();
      s.tx.transcript.findFirst.mockResolvedValue({ version: 2 });
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          summary: { summary: ' S ', key_decisions: ['a', ' ', null], meeting_sentiment: ' pos ', main_topic: ' T ' },
          insights: ['i1', ''],
          suggested_actions: ['do'],
        }),
      );
      expect(s.tx.transcript.create).toHaveBeenCalledWith({
        data: {
          meetingId: 'm1',
          version: 3,
          content: 'hello',
          diarization: {},
          summary: { summary: 'S', key_decisions: ['a'], meeting_sentiment: 'pos', main_topic: 'T' },
          insights: ['i1'],
          suggestedActions: ['do'],
        },
      });
      expect(s.tx.task.createMany).not.toHaveBeenCalled();
      expect(s.tx.transcriptBlocker.createMany).not.toHaveBeenCalled();
      expect(s.tx.meeting.update).toHaveBeenLastCalledWith({
        where: { id: 'm1' },
        data: { status: MeetingStatus.TASKS_EXTRACTED, lastProcessingError: null },
      });
    });

    it('omits summary/insights when empty or invalid', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', ok({ summary: { summary: '  ' }, insights: 'nope' }));
      const data = s.tx.transcript.create.mock.calls[0][0].data;
      expect(data.version).toBe(1);
      expect(data.summary).toBeUndefined();
      expect(data.insights).toBeUndefined();
      expect(data.suggestedActions).toBeUndefined();

      const s2 = setup();
      await s2.svc.handleWorkerResult('m1', ok({ summary: 'str' }));
      expect(s2.tx.transcript.create.mock.calls[0][0].data.summary).toBeUndefined();
    });

    it('summary with only summary text omits optional keys', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', ok({ summary: { summary: 'x' } }));
      expect(s.tx.transcript.create.mock.calls[0][0].data.summary).toEqual({ summary: 'x' });
    });

    it('summary with only a topic keeps empty summary text', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', ok({ summary: { main_topic: 'T' } }));
      expect(s.tx.transcript.create.mock.calls[0][0].data.summary).toEqual({ summary: '', main_topic: 'T' });
    });

    it('persists blockers, skipping blank/invalid entries', async () => {
      const s = setup();
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          blockers: [
            { description: ' DB down ', severity: ' high ' },
            { description: 'no sev' },
            { description: '   ' },
            { description: 5 },
            null,
          ],
        }),
      );
      expect(s.tx.transcriptBlocker.createMany).toHaveBeenCalledWith({
        data: [
          { meetingId: 'm1', projectId: 'p1', category: 'high', message: 'DB down' },
          { meetingId: 'm1', projectId: 'p1', category: null, message: 'no sev' },
        ],
      });
    });

    it('skips blockers when none valid / not array', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', ok({ blockers: [{ description: '' }] }));
      await s.svc.handleWorkerResult('m1', ok({ blockers: 'x' }));
      expect(s.tx.transcriptBlocker.createMany).not.toHaveBeenCalled();
    });

    it('skips cleanly when meeting disappears inside the transaction; no notifications', async () => {
      const s = setup();
      s.tx.meeting.findUnique.mockResolvedValue(null);
      s.prisma.task.findMany.mockResolvedValue([]);
      await expect(
        s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'T' }] })),
      ).resolves.toBeUndefined();
      expect(s.tx.transcript.create).not.toHaveBeenCalled();
      expect(s.prisma.project.findUnique).not.toHaveBeenCalled();
      expect(s.logger.warn).toHaveBeenCalledWith(
        { meetingId: 'm1' },
        expect.stringContaining('no longer exists'),
      );
    });
  });

  describe('task normalization', () => {
    it('creates assigned (SENT_TO_DEVELOPER) and unassigned (EXTRACTED) tasks', async () => {
      const s = setup();
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          tasks: [
            { title: ' Assigned ', description: ' d ', assigneeId: UUID_A, confidence: 0.9, jiraIssueKey: ' ab-1 ', suggested_status: 'Done' },
            { title: 'Unassigned' },
          ],
        }),
      );
      const rows = s.tx.task.createMany.mock.calls[0][0].data;
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual(
        expect.objectContaining({
          projectId: 'p1',
          createdById: 'creator',
          meetingId: 'm1',
          transcriptId: 't1',
          title: 'Assigned',
          description: 'd',
          status: TaskStatus.SENT_TO_DEVELOPER,
          assigneeId: UUID_A,
          confidenceScore: 0.9,
          jiraIssueKey: 'ab-1',
          jiraProposalAction: JiraProposalAction.TRANSITION,
          jiraProposalIssueKey: 'AB-1',
          jiraProposalTargetStatus: 'Done',
        }),
      );
      expect(rows[1]).toEqual(
        expect.objectContaining({
          status: TaskStatus.EXTRACTED,
          assigneeId: null,
          description: null,
          confidenceScore: null,
          jiraIssueKey: null,
          jiraProposalAction: JiraProposalAction.CREATE,
        }),
      );
    });

    it('uses transitioned_tasks + new_tasks when tasks absent/empty; falls back to nothing', async () => {
      const s = setup();
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          tasks: [],
          transitioned_tasks: [{ title: 'Tr', task_id: 'ab-9', suggested_status: 'Done' }],
          new_tasks: [{ title: 'New' }],
        }),
      );
      const rows = s.tx.task.createMany.mock.calls[0][0].data;
      expect(rows.map((r: { title: string }) => r.title)).toEqual(['Tr', 'New']);
      expect(rows[0].jiraIssueKey).toBe('ab-9');

      const s2 = setup();
      await s2.svc.handleWorkerResult('m1', ok({ new_tasks: [{ title: 'Only' }] }));
      expect(s2.tx.task.createMany.mock.calls[0][0].data).toHaveLength(1);

      const s3 = setup();
      await s3.svc.handleWorkerResult('m1', ok());
      expect(s3.tx.task.createMany).not.toHaveBeenCalled();
    });

    it('title falls back to description then "Extracted task"; skips non-objects; confidence coerced', async () => {
      const s = setup();
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          tasks: [
            { description: 'desc only', confidence: '0.5' },
            {},
            null,
            'str',
            { title: 'bad conf', confidence: 'abc' },
            { title: 'nan', confidence: NaN },
          ],
        }),
      );
      const rows = s.tx.task.createMany.mock.calls[0][0].data;
      expect(rows.map((r: { title: string }) => r.title)).toEqual(['desc only', 'Extracted task', 'bad conf', 'nan']);
      expect(rows[0].confidenceScore).toBe(0.5);
      expect(rows[2].confidenceScore).toBeNull();
      expect(rows[3].confidenceScore).toBeNull();
    });

    it('resolves assignee by uuid in assignee field', async () => {
      const s = setup();
      await s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'T', assignee: UUID_B }] }));
      expect(s.tx.task.createMany.mock.calls[0][0].data[0].assigneeId).toBe(UUID_B);
    });

    it('resolves assignee by name, email, local part, and unique substring', async () => {
      const s = setup();
      s.projectRepo.findMembersByProject.mockResolvedValue([
        { userId: 'u1', user: { id: 'u1', name: 'Alice Smith', email: 'alice@x.com' } },
        { userId: 'u2', user: { id: 'u2', name: 'Bob Jones', email: 'bobby@x.com' } },
        { userId: 'u3', user: { id: 'u3', name: 'Bobby Tables', email: null } },
        { userId: null, user: { id: 'ux', name: 'ghost', email: 'g@x' } },
        { userId: 'u9', user: null },
        { userId: 'u4', user: { id: 'u4', name: null, email: 'carol@x.com' } },
      ]);
      s.projectRepo.canAssignTasksToUser.mockResolvedValue(true);
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          tasks: [
            { title: '1', assignee: 'Alice Smith' },
            { title: '2', assignee: 'ALICE@x.com' },
            { title: '3', assignee: 'bobby' },
            { title: '4', assignee: 'carol@x' },
            { title: '5', assignee: 'smith' },
            { title: '6', assignee: 'bob' }, // ambiguous -> bob jones (name), bobby (email), bobby tables
            { title: '7', assignee: 'zzz' },
            { title: '8', assignee: '   ' },
          ],
        }),
      );
      const ids = s.tx.task.createMany.mock.calls[0][0].data.map((r: { assigneeId: string | null }) => r.assigneeId);
      expect(ids).toEqual(['u1', 'u1', 'u2', 'u4', 'u1', null, null, null]);
      expect(s.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ assignee: 'bob' }),
        expect.stringContaining('ambiguous'),
      );
    });

    it('leaves tasks unassigned (and warns) when member directory lookup fails', async () => {
      const s = setup();
      s.projectRepo.findMembersByProject.mockRejectedValue(new Error('db'));
      await s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'T', assignee: 'x' }] }));
      const rows = s.tx.task.createMany.mock.calls[0][0].data;
      expect(rows[0].assigneeId).toBeNull();
      expect(s.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: expect.any(String) }),
        expect.stringContaining('Failed to load project members'),
      );
    });

    it('does not throw on non-string assignee / assigneeId values', async () => {
      const s = setup();
      await s.svc.handleWorkerResult(
        'm1',
        ok({
          tasks: [
            { title: 'A', assignee: 123, assigneeId: { x: 1 } },
            { title: 'B', assignee: ['u'], assigneeId: 42 },
          ],
        } as never),
      );
      const rows = s.tx.task.createMany.mock.calls[0][0].data;
      expect(rows.map((r: { assigneeId: string | null }) => r.assigneeId)).toEqual([null, null]);
    });

    it('drops assignee who cannot be assigned tasks', async () => {
      const s = setup();
      s.projectRepo.canAssignTasksToUser.mockImplementation(async (_p: string, u: string) => u === UUID_A);
      await s.svc.handleWorkerResult(
        'm1',
        ok({ tasks: [{ title: 'ok', assigneeId: UUID_A }, { title: 'dropped', assigneeId: UUID_B }] }),
      );
      const rows = s.tx.task.createMany.mock.calls[0][0].data;
      expect(rows[0].status).toBe(TaskStatus.SENT_TO_DEVELOPER);
      expect(rows[1]).toEqual(expect.objectContaining({ assigneeId: null, status: TaskStatus.EXTRACTED }));
      expect(s.logger.warn).toHaveBeenCalledWith(expect.objectContaining({ assigneeId: UUID_B }), expect.any(String));
    });
  });

  describe('notifications', () => {
    it('notifies auto-assigned users and logs activity', async () => {
      const s = setup();
      s.prisma.task.findMany.mockResolvedValue([
        { id: 'k1', title: 'Fix', assigneeId: 'dev1' },
        { id: 'k2', title: 'Skip', assigneeId: null },
      ]);
      await s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'Fix', assigneeId: UUID_A }] }));
      await flush();
      expect(s.notification.notify).toHaveBeenCalledTimes(1);
      expect(s.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'dev1', type: 'task_assigned', metadata: { taskId: 'k1', projectId: 'p1' } }),
      );
      expect(s.activityLog.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'task.assigned', entityId: 'k1', projectId: 'p1' }),
      );
      expect(s.prisma.project.findUnique).not.toHaveBeenCalled();
    });

    it('swallows activity log / notification rejections for assigned tasks', async () => {
      const s = setup();
      s.prisma.task.findMany.mockResolvedValue([{ id: 'k1', title: 'Fix', assigneeId: 'dev1' }]);
      s.activityLog.log.mockRejectedValue(new Error('a'));
      s.notification.notify.mockRejectedValue(new Error('n'));
      await expect(s.svc.handleWorkerResult('m1', ok())).resolves.toBeUndefined();
      await flush();
    });

    it('notifies owner and active scrum masters once for a single unassigned task', async () => {
      const s = setup();
      s.prisma.projectMember.findMany.mockResolvedValue([
        { userId: 'sm1', user: { id: 'sm1', role: Role.SCRUM_MASTER } },
        { userId: 'dev', user: { id: 'dev', role: Role.DEVELOPER } },
        { userId: 'owner', user: { id: 'owner', role: Role.SCRUM_MASTER } },
        { userId: 'nouser', user: null },
        { userId: null, user: { id: 'z', role: Role.SCRUM_MASTER } },
      ]);
      await s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'A' }] }));
      await flush();
      const recips = s.notification.notify.mock.calls.map((c) => c[0].userId).sort();
      expect(recips).toEqual(['owner', 'sm1']);
      expect(s.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'tasks_pending_assignment',
          title: 'Task needs assignee',
          metadata: { meetingId: 'm1', projectId: 'p1', pendingTaskCount: 1 },
        }),
      );
      expect(s.activityLog.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'meeting.tasks_pending_assignment', metadata: { pendingTaskCount: 1 } }),
      );
    });

    it('uses plural wording for multiple unassigned tasks and swallows errors', async () => {
      const s = setup();
      s.notification.notify.mockRejectedValue(new Error('n'));
      s.activityLog.log.mockRejectedValue(new Error('a'));
      await s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'A' }, { title: 'B' }] }));
      await flush();
      expect(s.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ title: '2 tasks need assignees', body: expect.stringContaining('2 tasks') }),
      );
    });

    it('does not notify when project not found', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue(null);
      await s.svc.handleWorkerResult('m1', ok({ tasks: [{ title: 'A' }] }));
      await flush();
      expect(s.notification.notify).not.toHaveBeenCalled();
      expect(s.logger.warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('Project not found'));
    });
  });

  describe('cloudinary cleanup', () => {
    it('deletes recording after success', async () => {
      const s = setup({ id: 'm1', projectId: 'p1', status: MeetingStatus.PROCESSING, audioPublicId: 'pub1' });
      await s.svc.handleWorkerResult('m1', ok());
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledWith('pub1');
    });

    it('skips blank public ids', async () => {
      const s = setup({ id: 'm1', projectId: 'p1', status: MeetingStatus.PROCESSING, audioPublicId: '  ' });
      await s.svc.handleWorkerResult('m1', ok());
      expect(s.cloudinary.deleteByPublicId).not.toHaveBeenCalled();
    });

    it('does not throw when Cloudinary deletion fails', async () => {
      const s = setup({ id: 'm1', projectId: 'p1', status: MeetingStatus.PROCESSING, audioPublicId: 'pub1' });
      s.cloudinary.deleteByPublicId.mockRejectedValue(new Error('cdn'));
      await expect(s.svc.handleWorkerResult('m1', ok())).resolves.toBeUndefined();
      expect(s.logger.warn).toHaveBeenCalledWith(expect.objectContaining({ publicId: 'pub1' }), expect.any(String));
    });
  });
});
