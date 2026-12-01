import { JiraController } from './jira.controller';
import { AppException } from '../../common/errors/app.exception';

describe('JiraController', () => {
  const setup = (cfg: Record<string, string> = {}) => {
    const jira = {
      getAuthorizationUrl: jest.fn().mockReturnValue('https://auth'),
      handleCallback: jest.fn(),
      getConnectionStatus: jest.fn().mockResolvedValue({ connected: true }),
      disconnect: jest.fn(),
      listAvailableProjects: jest.fn(),
      refreshMyselfProfile: jest.fn(),
    };
    const issues = { getTransitions: jest.fn().mockReturnValue('tr'), transitionIssue: jest.fn().mockReturnValue('ok') };
    const config = { get: jest.fn((k: string) => cfg[k]) };
    const projects = { findById: jest.fn(), isOwner: jest.fn(), updateProject: jest.fn() };
    const ctrl = new JiraController(jira as never, issues as never, config as never, projects as never);
    return { ctrl, jira, issues, projects };
  };
  const user = { userId: 'u1' } as never;
  const res = () => ({ redirect: jest.fn() });

  it('connect redirects to the auth url', () => {
    const s = setup();
    const r = res();
    s.ctrl.connect(user, r as never);
    expect(r.redirect).toHaveBeenCalledWith('https://auth');
  });

  it('callback redirects to configured or default URL', async () => {
    const s = setup({ JIRA_OAUTH_SUCCESS_REDIRECT_URL: 'http://ok' });
    const r = res();
    await s.ctrl.callback('c', 's', r as never);
    expect(r.redirect).toHaveBeenCalledWith('http://ok');
    const d = setup();
    const r2 = res();
    await d.ctrl.callback(undefined as never, undefined as never, r2 as never);
    expect(d.jira.handleCallback).toHaveBeenCalledWith('', '');
    expect(r2.redirect).toHaveBeenCalledWith('http://localhost:8080/oauth-success?provider=jira');
  });

  it('callback redirects with error=oauth_failed when handleCallback rejects', async () => {
    const s = setup({ JIRA_OAUTH_SUCCESS_REDIRECT_URL: 'http://ok?provider=jira' });
    s.jira.handleCallback.mockRejectedValue(new Error('bad'));
    const r = res();
    await s.ctrl.callback('c', 's', r as never);
    expect(r.redirect).toHaveBeenCalledTimes(1);
    const url = new URL(r.redirect.mock.calls[0][0]);
    expect(url.searchParams.get('error')).toBe('oauth_failed');
    expect(url.searchParams.get('provider')).toBe('jira');
  });

  it('status and disconnect', async () => {
    const s = setup();
    expect(await s.ctrl.getStatus(user)).toEqual({ connected: true });
    expect(await s.ctrl.disconnect(user)).toEqual({ success: true });
    expect(s.jira.disconnect).toHaveBeenCalledWith('u1');
  });

  describe('listAvailableProjects', () => {
    it('passes through', async () => {
      const s = setup();
      s.jira.listAvailableProjects.mockResolvedValue({ items: [] });
      expect(await s.ctrl.listAvailableProjects(user, { query: 'q', maxResults: 5, startAt: 1 } as never)).toEqual({ items: [] });
      expect(s.jira.listAvailableProjects).toHaveBeenCalledWith('u1', { query: 'q', maxResults: 5, startAt: 1 });
    });
    it('maps not-connected', async () => {
      const s = setup();
      s.jira.listAvailableProjects.mockRejectedValue(new Error('Jira not connected'));
      await expect(s.ctrl.listAvailableProjects(user, {} as never)).rejects.toThrow(/Connect Jira first/);
    });
    it('maps other errors, including non-Error', async () => {
      const s = setup();
      s.jira.listAvailableProjects.mockRejectedValueOnce(new Error('kaput'));
      await expect(s.ctrl.listAvailableProjects(user, {} as never)).rejects.toThrow('kaput');
      s.jira.listAvailableProjects.mockRejectedValueOnce('str');
      await expect(s.ctrl.listAvailableProjects(user, {} as never)).rejects.toThrow('Failed to list Jira projects');
    });
  });

  describe('linkProject', () => {
    it('404 when missing', async () => {
      const s = setup();
      s.projects.findById.mockResolvedValue(null);
      await expect(s.ctrl.linkProject('p', user, { projectKey: 'K' })).rejects.toMatchObject({ status: 404 });
    });
    it('403 for non-owner', async () => {
      const s = setup();
      s.projects.findById.mockResolvedValue({ id: 'p' });
      s.projects.isOwner.mockResolvedValue(false);
      const err = await s.ctrl.linkProject('p', user, { projectKey: 'K' }).catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.getStatus()).toBe(403);
    });
    it('links trimmed key', async () => {
      const s = setup();
      s.projects.findById.mockResolvedValue({ id: 'p' });
      s.projects.isOwner.mockResolvedValue(true);
      expect(await s.ctrl.linkProject('p', user, { projectKey: ' KEY ' })).toEqual({ success: true });
      expect(s.projects.updateProject).toHaveBeenCalledWith('p', { jiraProjectKey: 'KEY' });
    });
  });

  describe('refreshProfile', () => {
    it('returns profile', async () => {
      const s = setup();
      s.jira.refreshMyselfProfile.mockResolvedValue({ accountId: 'a' });
      expect(await s.ctrl.refreshProfile(user)).toEqual({ accountId: 'a' });
    });
    it('400 when null', async () => {
      const s = setup();
      s.jira.refreshMyselfProfile.mockResolvedValue(null);
      await expect(s.ctrl.refreshProfile(user)).rejects.toMatchObject({ status: 400 });
    });
  });

  it('delegates transitions', () => {
    const s = setup();
    expect(s.ctrl.getIssueTransitions('p', 'K-1', user)).toBe('tr');
    expect(s.ctrl.transitionIssue('p', 'K-1', { transitionId: '21' } as never, user)).toBe('ok');
    expect(s.issues.transitionIssue).toHaveBeenCalledWith('p', 'K-1', '21', 'u1');
  });
});
