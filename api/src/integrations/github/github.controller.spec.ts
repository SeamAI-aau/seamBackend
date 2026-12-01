import { GithubController } from './github.controller';

describe('GithubController', () => {
  const setup = (cfg: Record<string, string> = {}) => {
    const github = {
      getAuthorizationUrl: jest.fn().mockReturnValue('https://gh/auth'),
      handleCallback: jest.fn(),
      getConnectionStatus: jest.fn().mockResolvedValue({ connected: true }),
      listAvailableRepositories: jest.fn(),
      disconnect: jest.fn(),
    };
    const sync = {
      linkRepo: jest.fn(),
      syncPullRequestsViaQueue: jest.fn().mockResolvedValue({ synced: 3 }),
      getPullRequests: jest.fn().mockResolvedValue({ items: [] }),
    };
    const webhook = { getWebhookSetup: jest.fn().mockReturnValue({ url: 'u' }) };
    const config = { get: jest.fn((k: string) => cfg[k]) };
    const repo = { findById: jest.fn(), isOwner: jest.fn(), isMember: jest.fn() };
    const ctrl = new GithubController(
      github as never,
      sync as never,
      webhook as never,
      config as never,
      repo as never,
    );
    return { ctrl, github, sync, webhook, repo };
  };
  const user = { userId: 'u1' } as never;
  const res = () => ({ redirect: jest.fn() });

  it('connect redirects to auth url', () => {
    const s = setup();
    const r = res();
    s.ctrl.connect(user, r as never);
    expect(s.github.getAuthorizationUrl).toHaveBeenCalledWith('u1');
    expect(r.redirect).toHaveBeenCalledWith('https://gh/auth');
  });

  it('callback redirects to configured or default URL', async () => {
    const s = setup({ GITHUB_OAUTH_SUCCESS_REDIRECT_URL: 'http://ok' });
    const r = res();
    await s.ctrl.callback('c', 's', r as never);
    expect(s.github.handleCallback).toHaveBeenCalledWith('c', 's');
    expect(r.redirect).toHaveBeenCalledWith('http://ok');
    const d = setup();
    const r2 = res();
    await d.ctrl.callback(undefined, undefined, r2 as never);
    expect(d.github.handleCallback).toHaveBeenCalledWith('', '');
    expect(r2.redirect).toHaveBeenCalledWith('http://localhost:8080/oauth-success?provider=github');
  });

  it('callback redirects to the success URL with error=oauth_failed when handleCallback rejects', async () => {
    const s = setup({ GITHUB_OAUTH_SUCCESS_REDIRECT_URL: 'http://ok?provider=github' });
    s.github.handleCallback.mockRejectedValue(new Error('bad'));
    const r = res();
    await s.ctrl.callback('c', 's', r as never);
    expect(r.redirect).toHaveBeenCalledTimes(1);
    const url = new URL(r.redirect.mock.calls[0][0]);
    expect(url.searchParams.get('error')).toBe('oauth_failed');
    expect(url.searchParams.get('provider')).toBe('github');
  });

  it('status, webhook setup, disconnect', async () => {
    const s = setup();
    expect(await s.ctrl.getStatus(user)).toEqual({ connected: true });
    expect(s.github.getConnectionStatus).toHaveBeenCalledWith('u1');
    expect(s.ctrl.getWebhookSetup()).toEqual({ url: 'u' });
    expect(await s.ctrl.disconnect(user)).toEqual({ success: true });
    expect(s.github.disconnect).toHaveBeenCalledWith('u1');
  });

  describe('listAvailableRepositories', () => {
    it('passes mapped query through', async () => {
      const s = setup();
      s.github.listAvailableRepositories.mockResolvedValue({ items: [1] });
      const r = await s.ctrl.listAvailableRepositories(user, { query: 'q', perPage: 10, page: 2 } as never);
      expect(r).toEqual({ items: [1] });
      expect(s.github.listAvailableRepositories).toHaveBeenCalledWith('u1', { query: 'q', perPage: 10, page: 2 });
    });
    it('maps not-connected to 400', async () => {
      const s = setup();
      s.github.listAvailableRepositories.mockRejectedValue(new Error('GitHub not connected'));
      await expect(s.ctrl.listAvailableRepositories(user, {} as never)).rejects.toMatchObject({ status: 400 });
    });
    it('maps other errors, including non-Error', async () => {
      const s = setup();
      s.github.listAvailableRepositories.mockRejectedValueOnce(new Error('kaput'));
      await expect(s.ctrl.listAvailableRepositories(user, {} as never)).rejects.toThrow('kaput');
      s.github.listAvailableRepositories.mockRejectedValueOnce('str');
      await expect(s.ctrl.listAvailableRepositories(user, {} as never)).rejects.toThrow(
        'Failed to list GitHub repositories',
      );
    });
  });

  describe('project access', () => {
    const access = (s: ReturnType<typeof setup>, found: boolean, owner: boolean, member: boolean) => {
      s.repo.findById.mockResolvedValue(found ? { id: 'p' } : null);
      s.repo.isOwner.mockResolvedValue(owner);
      s.repo.isMember.mockResolvedValue(member);
    };

    it('linkRepo succeeds for owner', async () => {
      const s = setup();
      access(s, true, true, false);
      expect(await s.ctrl.linkRepo('p', { repoUrl: 'https://github.com/a/b' } as never, user)).toEqual({
        success: true,
      });
      expect(s.sync.linkRepo).toHaveBeenCalledWith('p', 'https://github.com/a/b', 'u1');
    });
    it('linkRepo 404 for missing project', async () => {
      const s = setup();
      access(s, false, false, false);
      await expect(s.ctrl.linkRepo('p', { repoUrl: 'x' } as never, user)).rejects.toMatchObject({ status: 404 });
      expect(s.sync.linkRepo).not.toHaveBeenCalled();
    });
    it('linkRepo 403 for member who is not owner', async () => {
      const s = setup();
      access(s, true, false, true);
      await expect(s.ctrl.linkRepo('p', { repoUrl: 'x' } as never, user)).rejects.toMatchObject({ status: 403 });
      expect(s.sync.linkRepo).not.toHaveBeenCalled();
    });
    it('sync allows member, rejects outsider', async () => {
      const s = setup();
      access(s, true, false, true);
      expect(await s.ctrl.syncPullRequests('p', user)).toEqual({ synced: 3 });
      expect(s.sync.syncPullRequestsViaQueue).toHaveBeenCalledWith('p');
      access(s, true, false, false);
      await expect(s.ctrl.syncPullRequests('p', user)).rejects.toMatchObject({ status: 403 });
    });
    it('getPullRequests applies pagination defaults and access check', async () => {
      const s = setup();
      access(s, true, true, false);
      await s.ctrl.getPullRequests('p', user, {} as never);
      expect(s.sync.getPullRequests).toHaveBeenLastCalledWith('p', 1, 20);
      await s.ctrl.getPullRequests('p', user, { page: 4, limit: 9 } as never);
      expect(s.sync.getPullRequests).toHaveBeenLastCalledWith('p', 4, 9);
      access(s, true, false, false);
      await expect(s.ctrl.getPullRequests('p', user, {} as never)).rejects.toMatchObject({ status: 403 });
    });
  });
});
