import { Logger } from '@nestjs/common';
import axios from 'axios';
import { UnrecoverableError } from 'bullmq';
import { JiraProposalAction, TaskStatus } from '@prisma/client';
import { JiraSyncService } from './jira-sync.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn() },
  isAxiosError: (e: { isAxiosError?: boolean } | undefined) => !!e?.isAxiosError,
}));

const post = (axios as unknown as { post: jest.Mock }).post;
const axiosErr = (status?: number, data?: unknown, message = 'fail') => ({
  isAxiosError: true,
  message,
  response: status ? { status, data } : undefined,
});

describe('JiraSyncService', () => {
  const baseTask = (over: Record<string, unknown> = {}) => ({
    id: 't1',
    title: 'Title',
    description: 'Desc',
    status: TaskStatus.APPROVED,
    jiraIssueKey: null,
    assigneeId: null,
    jiraProposalAction: null,
    jiraProposalIssueKey: null,
    jiraProposalTransitionId: null,
    jiraProposalTargetStatus: null,
    project: { id: 'p1', ownerId: 'o1', jiraProjectKey: 'PRJ' },
    ...over,
  });

  const setup = () => {
    const taskRepo = {
      findByIdWithProject: jest.fn().mockResolvedValue(baseTask()),
      setJiraSyncLastError: jest.fn(),
      markAsCreatedInJira: jest.fn(),
    };
    const jiraRepo = { findAccountByUserId: jest.fn() };
    const jiraService = { getValidAccessToken: jest.fn().mockResolvedValue({ accessToken: 'tok', cloudId: 'cl' }) };
    const issueService = {
      getTransitions: jest.fn().mockResolvedValue({ transitions: [{ id: '31' }] }),
      resolveTransitionId: jest.fn().mockReturnValue('31'),
      transitionIssue: jest.fn(),
    };
    const svc = new JiraSyncService(taskRepo as never, jiraRepo as never, jiraService as never, issueService as never);
    return { svc, taskRepo, jiraRepo, jiraService, issueService };
  };

  beforeEach(() => jest.resetAllMocks());

  describe('skips', () => {
    it('task not found', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(null);
      await s.svc.syncTaskToJira('t1');
      expect(post).not.toHaveBeenCalled();
    });
    it('already synced', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(baseTask({ jiraIssueKey: 'PRJ-1' }));
      await s.svc.syncTaskToJira('t1');
      expect(s.jiraService.getValidAccessToken).not.toHaveBeenCalled();
    });
    it('not approved', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(baseTask({ status: TaskStatus.SENT_TO_DEVELOPER }));
      await s.svc.syncTaskToJira('t1');
      expect(s.jiraService.getValidAccessToken).not.toHaveBeenCalled();
    });
  });

  it('fails unrecoverably without a project key', async () => {
    const s = setup();
    s.taskRepo.findByIdWithProject.mockResolvedValue(baseTask({ project: { id: 'p1', ownerId: 'o1', jiraProjectKey: ' ' } }));
    await expect(s.svc.syncTaskToJira('t1')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', expect.stringContaining('no Jira project key'));
  });

  describe('create', () => {
    it('creates an issue with ADF description and marks the task', async () => {
      const s = setup();
      post.mockResolvedValue({ data: { key: 'PRJ-7' } });
      await s.svc.syncTaskToJira('t1');
      const [url, body, cfg] = post.mock.calls[0];
      expect(url).toBe('https://api.atlassian.com/ex/jira/cl/rest/api/3/issue');
      expect(body.fields).toMatchObject({ project: { key: 'PRJ' }, summary: 'Title', issuetype: { name: 'Task' } });
      expect(body.fields.description.content[0].content[0].text).toBe('Desc');
      expect(body.fields.assignee).toBeUndefined();
      expect(cfg.headers.Authorization).toBe('Bearer tok');
      expect(s.taskRepo.markAsCreatedInJira).toHaveBeenCalledWith('t1', 'PRJ-7');
    });

    it('uses placeholder description and assigns a connected assignee', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(baseTask({ description: '', assigneeId: 'u2' }));
      s.jiraRepo.findAccountByUserId.mockResolvedValue({ accountId: ' acc ' });
      post.mockResolvedValue({ data: { key: 'PRJ-8' } });
      await s.svc.syncTaskToJira('t1');
      const body = post.mock.calls[0][1];
      expect(body.fields.description.content[0].content[0].text).toBe('No description provided.');
      expect(body.fields.assignee).toEqual({ id: 'acc' });
    });

    it('skips assignee when not connected or accountId blank', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(baseTask({ assigneeId: 'u2' }));
      post.mockResolvedValue({ data: { key: 'K-1' } });
      s.jiraRepo.findAccountByUserId.mockResolvedValueOnce(null).mockResolvedValueOnce({ accountId: '  ' });
      await s.svc.syncTaskToJira('t1');
      await s.svc.syncTaskToJira('t1');
      expect(post.mock.calls[0][1].fields.assignee).toBeUndefined();
      expect(post.mock.calls[1][1].fields.assignee).toBeUndefined();
    });

    it('records error and rethrows when token retrieval fails', async () => {
      const s = setup();
      const err = new Error('Jira not connected');
      s.jiraService.getValidAccessToken.mockRejectedValue(err);
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBe(err);
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', 'Jira not connected');
    });

    it.each([400, 404])('HTTP %i becomes UnrecoverableError with errorMessages', async (status) => {
      const s = setup();
      post.mockRejectedValue(axiosErr(status, { errorMessages: ['a', 'b'] }));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBeInstanceOf(UnrecoverableError);
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', 'a; b');
    });

    it('formats field errors and rethrows retryable 500', async () => {
      const s = setup();
      const e = axiosErr(500, { errors: { summary: 'required' } });
      post.mockRejectedValue(e);
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBe(e);
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', '{"summary":"required"}');
    });

    it('formats HTTP status with string body tail, and unknown status', async () => {
      const s = setup();
      post.mockRejectedValueOnce(axiosErr(502, 'Bad gateway body', 'boom'));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBeDefined();
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenLastCalledWith('t1', 'HTTP 502 boom — Bad gateway body');
      post.mockRejectedValueOnce(axiosErr(undefined, undefined, 'ECONNRESET'));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBeDefined();
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenLastCalledWith('t1', 'HTTP ? ECONNRESET');
    });

    it('formats object data without messages/errors via status line', async () => {
      const s = setup();
      post.mockRejectedValue(axiosErr(500, { foo: 1 }, 'm'));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBeDefined();
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', 'HTTP 500 m');
    });

    it('formats plain Error and non-error throwables', async () => {
      const s = setup();
      post.mockRejectedValueOnce(new Error('plain'));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toThrow('plain');
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenLastCalledWith('t1', 'plain');
      post.mockRejectedValueOnce('str');
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBe('str');
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenLastCalledWith('t1', 'str');
    });
  });

  describe('approved transition', () => {
    const transitionTask = (over: Record<string, unknown> = {}) =>
      baseTask({
        jiraProposalAction: JiraProposalAction.TRANSITION,
        jiraProposalIssueKey: ' prj-5 ',
        jiraProposalTransitionId: 't',
        jiraProposalTargetStatus: 'Done',
        ...over,
      });

    it('transitions the issue and marks the task', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask());
      await s.svc.syncTaskToJira('t1');
      expect(s.issueService.getTransitions).toHaveBeenCalledWith('p1', 'PRJ-5', 'o1');
      expect(s.issueService.resolveTransitionId).toHaveBeenCalledWith([{ id: '31' }], 't', 'Done');
      expect(s.issueService.transitionIssue).toHaveBeenCalledWith('p1', 'PRJ-5', '31', 'o1');
      expect(s.taskRepo.markAsCreatedInJira).toHaveBeenCalledWith('t1', 'PRJ-5');
      expect(post).not.toHaveBeenCalled();
    });

    it('logs the normalised (uppercase) proposal issue key', async () => {
      const s = setup();
      const spy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask());
      await s.svc.syncTaskToJira('t1');
      expect(spy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('issueKey=PRJ-5');
      spy.mockRestore();
    });

    it('falls through to create when TRANSITION has a blank issue key', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask({ jiraProposalIssueKey: ' ' }));
      post.mockResolvedValue({ data: { key: 'PRJ-1' } });
      await s.svc.syncTaskToJira('t1');
      expect(post).toHaveBeenCalled();
    });

    it('rethrows UnrecoverableError as is', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask());
      const err = new UnrecoverableError('nope');
      s.issueService.transitionIssue.mockRejectedValue(err);
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBe(err);
    });

    it('converts 4xx AppException to UnrecoverableError using its message', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask());
      s.issueService.getTransitions.mockRejectedValue(new AppException(ErrorCode.VALIDATION_ERROR, 'bad transition', 400));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBeInstanceOf(UnrecoverableError);
      expect(s.taskRepo.setJiraSyncLastError).toHaveBeenCalledWith('t1', 'bad transition');
    });

    it('rethrows 5xx AppException', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask());
      const err = new AppException(ErrorCode.VALIDATION_ERROR, 'upstream', 502);
      s.issueService.getTransitions.mockRejectedValue(err);
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBe(err);
    });

    it('maps axios 404 to Unrecoverable and other errors rethrown', async () => {
      const s = setup();
      s.taskRepo.findByIdWithProject.mockResolvedValue(transitionTask());
      s.issueService.getTransitions.mockRejectedValueOnce(axiosErr(404));
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBeInstanceOf(UnrecoverableError);
      const generic = new Error('net');
      s.issueService.getTransitions.mockRejectedValueOnce(generic);
      await expect(s.svc.syncTaskToJira('t1')).rejects.toBe(generic);
    });
  });
});
