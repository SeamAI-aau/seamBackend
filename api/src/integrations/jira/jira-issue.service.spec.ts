import axios from 'axios';
import { JiraIssueService } from './jira-issue.service';
import { AppException } from '../../common/errors/app.exception';

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
  isAxiosError: (e: { isAxiosError?: boolean } | undefined) => !!e?.isAxiosError,
}));

const ax = axios as unknown as Record<'get' | 'post' | 'put' | 'delete', jest.Mock>;
const axiosErr = (status?: number, data?: unknown) => ({ isAxiosError: true, response: status ? { status, data } : undefined });

describe('JiraIssueService', () => {
  const setup = () => {
    const jira = {
      getValidAccessToken: jest.fn().mockResolvedValue({ accessToken: 'tok', cloudId: 'cl', siteUrl: 'https://s.net/' }),
      getApiBaseUrl: jest.fn((c: string) => `https://base/${c}`),
    };
    const projects = {
      findById: jest.fn().mockResolvedValue({ id: 'p', ownerId: 'o', jiraProjectKey: 'PRJ' }),
      isOwner: jest.fn().mockResolvedValue(true),
      isMember: jest.fn().mockResolvedValue(false),
    };
    return { svc: new JiraIssueService(jira as never, projects as never), jira, projects };
  };
  const catchErr = (p: Promise<unknown>) => p.catch((e) => e) as Promise<AppException>;

  beforeEach(() => jest.resetAllMocks());

  describe('access checks', () => {
    it('404 when project missing', async () => {
      const s = setup();
      s.projects.findById.mockResolvedValue(null);
      expect((await catchErr(s.svc.getTransitions('p', 'k', 'u'))).getStatus()).toBe(404);
    });

    it('403 for non-owner non-member', async () => {
      const s = setup();
      s.projects.isOwner.mockResolvedValue(false);
      expect((await catchErr(s.svc.getTransitions('p', 'k', 'u'))).getStatus()).toBe(403);
    });

    it('allows members', async () => {
      const s = setup();
      s.projects.isOwner.mockResolvedValue(false);
      s.projects.isMember.mockResolvedValue(true);
      ax.get.mockResolvedValue({ data: {} });
      await expect(s.svc.getTransitions('p', 'k', 'u')).resolves.toEqual({ transitions: [] });
    });

    it('404 from owner-token lookup when project disappears', async () => {
      const s = setup();
      s.projects.findById.mockResolvedValueOnce({ id: 'p' }).mockResolvedValueOnce(null);
      expect((await catchErr(s.svc.getTransitions('p', 'k', 'u'))).getStatus()).toBe(404);
    });

    it('400 when no jira project key', async () => {
      const s = setup();
      s.projects.findById.mockResolvedValue({ id: 'p', ownerId: 'o', jiraProjectKey: ' ' });
      const e = await catchErr(s.svc.getTransitions('p', 'k', 'u'));
      expect(e.getStatus()).toBe(400);
      expect(e.message).toMatch(/no Jira project key/);
    });

    it('400 when owner is not connected', async () => {
      const s = setup();
      s.jira.getValidAccessToken.mockRejectedValue(new Error('x'));
      const e = await catchErr(s.svc.getTransitions('p', 'k', 'u'));
      expect(e.getStatus()).toBe(400);
      expect(e.message).toMatch(/not connected/);
    });
  });

  describe('getTransitions', () => {
    it('fetches transitions for an upper-cased, encoded key', async () => {
      const s = setup();
      ax.get.mockResolvedValue({ data: { transitions: [{ id: '1' }] } });
      const res = await s.svc.getTransitions('p', ' prj-1 ', 'u');
      expect(res).toEqual({ transitions: [{ id: '1' }] });
      expect(ax.get.mock.calls[0][0]).toBe('https://base/cl/issue/PRJ-1/transitions');
      expect(ax.get.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    });

    it('wraps failures', async () => {
      const s = setup();
      ax.get.mockRejectedValue(axiosErr(404, { errorMessages: ['gone'] }));
      const e = await catchErr(s.svc.getTransitions('p', 'k', 'u'));
      expect(e.getStatus()).toBe(404);
      expect(e.message).toBe('gone');
    });
  });

  describe('resolveTransitionId', () => {
    const { svc } = setup();
    const transitions = [
      { id: '11', name: 'Start', to: { id: '3', name: 'In Progress' } },
      { id: '21', name: 'Finish', to: { id: '4', name: 'Done' } },
      { id: '', name: 'Broken', to: { id: '5', name: 'Broken' } },
    ];
    it('prefers explicit id', () => {
      expect(svc.resolveTransitionId(transitions, ' 99 ', 'Done')).toBe('99');
    });
    it('matches on to.name case-insensitively', () => {
      expect(svc.resolveTransitionId(transitions, null, ' done ')).toBe('21');
    });
    it('matches on transition name', () => {
      expect(svc.resolveTransitionId(transitions, undefined, 'start')).toBe('11');
    });
    it('throws when neither id nor target given', () => {
      expect(() => svc.resolveTransitionId(transitions, ' ', ' ')).toThrow(/required/);
      expect(() => svc.resolveTransitionId(transitions, null, null)).toThrow(AppException);
    });
    it('throws when no match or match has no id', () => {
      expect(() => svc.resolveTransitionId(transitions, null, 'Nope')).toThrow(/No Jira transition/);
      expect(() => svc.resolveTransitionId(transitions, null, 'broken')).toThrow(/No Jira transition/);
    });
    it('tolerates transitions lacking to/name', () => {
      expect(() => svc.resolveTransitionId([{ id: '1' } as never], null, 'x')).toThrow(/No Jira transition/);
    });
  });

  describe('transitionIssue', () => {
    it('posts the transition', async () => {
      const s = setup();
      ax.post.mockResolvedValue({});
      const res = await s.svc.transitionIssue('p', 'prj-2', ' 31 ', 'u');
      expect(res).toEqual({ issueKey: 'PRJ-2', transitionId: '31', applied: true });
      expect(ax.post.mock.calls[0][1]).toEqual({ transition: { id: '31' } });
    });

    it('rejects blank transition id', async () => {
      const s = setup();
      const e = await catchErr(s.svc.transitionIssue('p', 'k', '  ', 'u'));
      expect(e.getStatus()).toBe(400);
      expect(ax.post).not.toHaveBeenCalled();
    });

    it('maps 403 to FORBIDDEN', async () => {
      const s = setup();
      ax.post.mockRejectedValue(axiosErr(403, { errorMessages: ['nope'] }));
      const e = await catchErr(s.svc.transitionIssue('p', 'k', '1', 'u'));
      expect(e.getStatus()).toBe(403);
      expect(e.errorCode).toBe('FORBIDDEN');
      expect(e.message).toBe('nope');
    });

    it('maps 401 to UNAUTHORIZED telling the user to reconnect Jira', async () => {
      const s = setup();
      ax.post.mockRejectedValue(axiosErr(401, { errorMessages: ['expired'] }));
      const e = await catchErr(s.svc.transitionIssue('p', 'k', '1', 'u'));
      expect(e.getStatus()).toBe(401);
      expect(e.errorCode).toBe('UNAUTHORIZED');
      expect(e.message).toMatch(/reconnect Jira/i);
    });

    it('maps 400 to VALIDATION_ERROR and 5xx to 502', async () => {
      const s = setup();
      ax.post.mockRejectedValueOnce(axiosErr(400, { errorMessages: ['bad'] }));
      const e400 = await catchErr(s.svc.transitionIssue('p', 'k', '1', 'u'));
      expect(e400.getStatus()).toBe(400);
      expect(e400.errorCode).toBe('VALIDATION_ERROR');
      ax.post.mockRejectedValueOnce(axiosErr(503, {}));
      const e503 = await catchErr(s.svc.transitionIssue('p', 'k', '1', 'u'));
      expect(e503.getStatus()).toBe(502);
    });
  });

  describe('getIssueDetails', () => {
    it('maps full fields', async () => {
      const s = setup();
      ax.get.mockResolvedValue({
        data: {
          key: 'PRJ-1',
          fields: {
            summary: 'S',
            status: { name: 'Done', statusCategory: { name: 'Done' } },
            priority: { name: 'High' },
            assignee: { displayName: 'Ann', emailAddress: 'a@x' },
            updated: 'u',
            created: 'c',
          },
        },
      });
      expect(await s.svc.getIssueDetails('p', 'prj-1', 'u')).toEqual({
        issueKey: 'PRJ-1', summary: 'S', status: 'Done', statusCategory: 'Done', priority: 'High',
        assignee: 'Ann', updatedAt: 'u', createdAt: 'c',
      });
    });

    it('falls back to email, then nulls', async () => {
      const s = setup();
      ax.get.mockResolvedValueOnce({ data: { key: 'K', fields: { assignee: { emailAddress: 'a@x' } } } });
      expect((await s.svc.getIssueDetails('p', 'k', 'u')).assignee).toBe('a@x');
      ax.get.mockResolvedValueOnce({ data: { key: 'K' } });
      expect(await s.svc.getIssueDetails('p', 'k', 'u')).toMatchObject({
        summary: null, status: null, statusCategory: null, priority: null, assignee: null, updatedAt: null, createdAt: null,
      });
    });

    it('maps errors', async () => {
      const s = setup();
      ax.get.mockRejectedValue(axiosErr(500));
      const e = await catchErr(s.svc.getIssueDetails('p', 'k', 'u'));
      expect(e.getStatus()).toBe(502);
      expect(e.message).toBe('Failed to load Jira issue details');
    });
  });

  describe('getPriorities', () => {
    it('returns priorities, defaulting to []', async () => {
      const s = setup();
      ax.get.mockResolvedValueOnce({ data: [{ id: '1', name: 'High' }] });
      expect(await s.svc.getPriorities('p', 'u')).toEqual({ priorities: [{ id: '1', name: 'High' }] });
      ax.get.mockResolvedValueOnce({ data: undefined });
      expect(await s.svc.getPriorities('p', 'u')).toEqual({ priorities: [] });
    });
    it('maps errors', async () => {
      const s = setup();
      ax.get.mockRejectedValue(new Error('x'));
      const e = await catchErr(s.svc.getPriorities('p', 'u'));
      expect(e.getStatus()).toBe(400);
      expect(e.message).toBe('Failed to load Jira priorities');
    });
  });

  describe('getAssignableUsers', () => {
    it('returns users, defaulting to []', async () => {
      const s = setup();
      ax.get.mockResolvedValueOnce({ data: [{ accountId: 'a' }] });
      expect(await s.svc.getAssignableUsers('p', 'k-1', 'u')).toEqual({ users: [{ accountId: 'a' }] });
      expect(ax.get.mock.calls[0][1].params).toEqual({ issueKey: 'K-1', maxResults: 50 });
      ax.get.mockResolvedValueOnce({ data: null });
      expect(await s.svc.getAssignableUsers('p', 'k', 'u')).toEqual({ users: [] });
    });
    it('maps errors', async () => {
      const s = setup();
      ax.get.mockRejectedValue(axiosErr(404));
      expect((await catchErr(s.svc.getAssignableUsers('p', 'k', 'u'))).getStatus()).toBe(404);
    });
  });

  describe('updateIssueFields', () => {
    it('updates summary + priority and sets assignee', async () => {
      const s = setup();
      ax.put.mockResolvedValue({});
      const res = await s.svc.updateIssueFields('p', 'k-1', 'u', {
        summary: 'New', priorityName: ' High ', assigneeAccountId: 'acc',
      });
      expect(res).toEqual({ issueKey: 'K-1', updated: true });
      expect(ax.put.mock.calls[0][1]).toEqual({ fields: { summary: 'New', priority: { name: 'High' } } });
      expect(ax.put.mock.calls[1][0]).toContain('/assignee');
      expect(ax.put.mock.calls[1][1]).toEqual({ accountId: 'acc' });
    });

    it('unassigns on null or empty string', async () => {
      const s = setup();
      ax.put.mockResolvedValue({});
      await s.svc.updateIssueFields('p', 'k', 'u', { assigneeAccountId: null });
      await s.svc.updateIssueFields('p', 'k', 'u', { assigneeAccountId: '' });
      expect(ax.put).toHaveBeenCalledTimes(2);
      expect(ax.put.mock.calls[0][1]).toEqual({ accountId: null });
      expect(ax.put.mock.calls[1][1]).toEqual({ accountId: null });
    });

    it('skips calls when nothing to update (blank priority ignored)', async () => {
      const s = setup();
      await s.svc.updateIssueFields('p', 'k', 'u', { priorityName: '  ' });
      expect(ax.put).not.toHaveBeenCalled();
    });

    it('maps errors', async () => {
      const s = setup();
      ax.put.mockRejectedValue(axiosErr(400, { errorMessages: ['bad'] }));
      const e = await catchErr(s.svc.updateIssueFields('p', 'k', 'u', { summary: 's' }));
      expect(e.getStatus()).toBe(400);
      expect(e.message).toBe('bad');
    });
  });

  describe('deleteIssue', () => {
    it('deletes', async () => {
      const s = setup();
      ax.delete.mockResolvedValue({});
      expect(await s.svc.deleteIssue('p', 'k-9', 'u')).toEqual({ issueKey: 'K-9', deleted: true });
    });
    it('maps errors', async () => {
      const s = setup();
      ax.delete.mockRejectedValue(axiosErr(502));
      expect((await catchErr(s.svc.deleteIssue('p', 'k', 'u'))).getStatus()).toBe(502);
    });
  });

  describe('getBrowseUrl', () => {
    it('builds browse url trimming trailing slash', async () => {
      const s = setup();
      expect(await s.svc.getBrowseUrl('p', 'k-1', 'u')).toEqual({ browseUrl: 'https://s.net/browse/K-1', issueKey: 'K-1' });
    });
    it('returns null when no site url', async () => {
      const s = setup();
      s.jira.getValidAccessToken.mockResolvedValue({ accessToken: 't', cloudId: 'c' });
      expect(await s.svc.getBrowseUrl('p', 'k-1', 'u')).toEqual({ browseUrl: null, issueKey: 'K-1' });
    });
  });
});
