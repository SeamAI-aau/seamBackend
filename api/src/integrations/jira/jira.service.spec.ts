import axios from 'axios';
import { JiraService } from './jira.service';
import { encrypt, decrypt } from '../../common/utils/encryption.util';
import { signOAuthState, verifyOAuthState } from '../../common/utils/oauth-state.util';

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const mockedAxios = axios as unknown as { get: jest.Mock; post: jest.Mock };
const SECRET = 'test-secret';
const JWT = 'jwt-secret-for-tests';
const stateFor = (userId: string, purpose: 'github' | 'jira' = 'jira', secret = JWT) =>
  signOAuthState(secret, { userId, purpose });

describe('JiraService', () => {
  const setup = (cfg: Record<string, string | undefined> = {}) => {
    const config = {
      get: jest.fn((k: string) =>
        k in cfg
          ? cfg[k]
          : ({
              JIRA_CLIENT_ID: 'cid',
              JIRA_CLIENT_SECRET: 'csecret',
              JIRA_REDIRECT_URI: 'http://cb',
              TOKEN_ENCRYPTION_SECRET: SECRET,
              JWT_SECRET: JWT,
            } as Record<string, string>)[k],
      ),
    };
    const repo = {
      findAccountByUserId: jest.fn(),
      updateTokens: jest.fn(),
      upsertAccount: jest.fn(),
      deleteByUserId: jest.fn(),
    };
    const svc = new JiraService(config as never, repo as never);
    return { svc, repo, config };
  };

  beforeEach(() => jest.resetAllMocks());

  describe('getAuthorizationUrl', () => {
    it('builds the Atlassian consent URL', () => {
      const { svc } = setup();
      const url = new URL(svc.getAuthorizationUrl('u1'));
      expect(url.origin + url.pathname).toBe('https://auth.atlassian.com/authorize');
      const state = url.searchParams.get('state')!;
      expect(state).not.toBe('u1');
      expect(verifyOAuthState(JWT, state, 'jira')?.userId).toBe('u1');
      expect(url.searchParams.get('client_id')).toBe('cid');
      expect(url.searchParams.get('scope')).toContain('offline_access');
    });

    it('throws when client id or redirect uri is missing/blank', () => {
      expect(() => setup({ JIRA_CLIENT_ID: undefined, JIRA_REDIRECT_URI: 'x' }).svc.getAuthorizationUrl('u')).toThrow(
        /not configured/,
      );
      expect(() => setup({ JIRA_CLIENT_ID: 'x', JIRA_REDIRECT_URI: '  ' }).svc.getAuthorizationUrl('u')).toThrow(
        /not configured/,
      );
    });
  });

  describe('handleCallback', () => {
    const tokenRes = { data: { access_token: 'at', refresh_token: 'rt', expires_in: 3600 } };

    it('exchanges the code, stores encrypted tokens + site, and refreshes profile', async () => {
      const { svc, repo } = setup();
      mockedAxios.post.mockResolvedValue(tokenRes);
      mockedAxios.get
        .mockResolvedValueOnce({ data: [{ id: 'cloud1', url: ' https://x.atlassian.net ' }] })
        .mockResolvedValueOnce({ data: { accountId: 'acc', displayName: 'D', emailAddress: 'e@x' } });
      const acct = { accessToken: 'ea', refreshToken: 'er', expiresAt: new Date(), cloudId: 'cloud1' };
      repo.findAccountByUserId.mockResolvedValue(acct);

      await svc.handleCallback('code', stateFor('u1'));

      expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ grant_type: 'authorization_code', code: 'code' });
      const first = repo.upsertAccount.mock.calls[0];
      expect(first[0]).toBe('u1');
      expect(decrypt(first[1].accessToken, SECRET)).toBe('at');
      expect(decrypt(first[1].refreshToken, SECRET)).toBe('rt');
      expect(first[1]).toMatchObject({ cloudId: 'cloud1', siteUrl: 'https://x.atlassian.net' });
      expect(repo.upsertAccount.mock.calls[1][1]).toMatchObject({ accountId: 'acc', displayName: 'D', emailAddress: 'e@x' });
    });

    it('stores null siteUrl when absent/blank', async () => {
      const { svc, repo } = setup();
      mockedAxios.post.mockResolvedValue(tokenRes);
      mockedAxios.get
        .mockResolvedValueOnce({ data: [{ id: 'c', url: '  ' }] })
        .mockRejectedValueOnce(new Error('myself fail'));
      await svc.handleCallback('code', stateFor('u1'));
      const data = repo.upsertAccount.mock.calls[0][1];
      expect(data.siteUrl).toBeNull();
      expect(decrypt(data.accessToken, SECRET)).toBe('at');
    });

    it('rejects forged/raw/wrong-purpose/foreign-secret state before any network call', async () => {
      const { svc, repo } = setup();
      for (const state of ['u1', '', stateFor('u1', 'github'), stateFor('u1', 'jira', 'attacker')]) {
        await expect(svc.handleCallback('c', state)).rejects.toThrow(/invalid or expired state/);
      }
      expect(mockedAxios.post).not.toHaveBeenCalled();
      expect(repo.upsertAccount).not.toHaveBeenCalled();
    });

    it('fails closed when TOKEN_ENCRYPTION_SECRET is missing', async () => {
      const { svc, repo } = setup({ TOKEN_ENCRYPTION_SECRET: undefined });
      mockedAxios.post.mockResolvedValue(tokenRes);
      mockedAxios.get.mockResolvedValueOnce({ data: [{ id: 'c', url: 'u' }] });
      await expect(svc.handleCallback('c', stateFor('u'))).rejects.toThrow(/TOKEN_ENCRYPTION_SECRET/);
      expect(repo.upsertAccount).not.toHaveBeenCalled();
    });

    it('throws when no cloud resource is returned', async () => {
      const { svc, repo } = setup();
      mockedAxios.post.mockResolvedValue(tokenRes);
      mockedAxios.get.mockResolvedValue({ data: [] });
      await expect(svc.handleCallback('c', stateFor('u'))).rejects.toThrow('No Jira cloud resource returned');
      expect(repo.upsertAccount).not.toHaveBeenCalled();
    });
  });

  describe('refreshMyselfProfile', () => {
    it('uses provided token/cloud and upserts profile with nulls for missing fields', async () => {
      const { svc, repo } = setup();
      mockedAxios.get.mockResolvedValue({ data: { accountId: 'acc' } });
      repo.findAccountByUserId.mockResolvedValue({ accessToken: 'a', refreshToken: 'r', expiresAt: new Date(), cloudId: 'c' });
      const res = await svc.refreshMyselfProfile('u1', 'tok', 'cl');
      expect(res).toEqual({ accountId: 'acc' });
      expect(mockedAxios.get.mock.calls[0][0]).toContain('/ex/jira/cl/rest/api/3/myself');
      expect(repo.upsertAccount.mock.calls[0][1]).toMatchObject({ displayName: null, emailAddress: null });
    });

    it('resolves a valid token when none is supplied', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: encrypt('plain', SECRET),
        refreshToken: 'r',
        expiresAt: new Date(Date.now() + 3600_000),
        cloudId: 'cc',
      });
      mockedAxios.get.mockResolvedValue({ data: { accountId: 'a' } });
      await svc.refreshMyselfProfile('u1');
      expect(mockedAxios.get.mock.calls[0][1].headers.Authorization).toBe('Bearer plain');
    });

    it('returns null when the account is missing or the request fails', async () => {
      const { svc, repo } = setup();
      mockedAxios.get.mockResolvedValue({ data: { accountId: 'a' } });
      repo.findAccountByUserId.mockResolvedValue(null);
      expect(await svc.refreshMyselfProfile('u', 't', 'c')).toBeNull();
      mockedAxios.get.mockRejectedValue(new Error('x'));
      expect(await svc.refreshMyselfProfile('u', 't', 'c')).toBeNull();
    });
  });

  describe('listAvailableProjects', () => {
    const validAccount = () => ({
      accessToken: encrypt('tok', SECRET),
      refreshToken: 'r',
      expiresAt: new Date(Date.now() + 3600_000),
      cloudId: 'cl',
    });

    it('maps results with clamped paging and query', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue(validAccount());
      mockedAxios.get.mockResolvedValue({
        data: {
          values: [
            { id: '1', key: 'A', name: 'Alpha', projectTypeKey: 'software', avatarUrls: { '24x24': 'big' } },
            { id: '2', key: 'B', name: 'Beta', avatarUrls: { '16x16': 'small' } },
            { id: '3', key: 'C', name: 'Gamma' },
          ],
        },
      });
      const res = await svc.listAvailableProjects('u', { query: ' al ', maxResults: 1000, startAt: -5 });
      const url = mockedAxios.get.mock.calls[0][0] as string;
      expect(url).toContain('maxResults=100');
      expect(url).toContain('startAt=0');
      expect(url).toContain('query=al');
      expect(res.items.map((i) => i.avatarUrl)).toEqual(['big', 'small', null]);
      expect(res.items[0].projectTypeKey).toBe('software');
      expect(res.items[1].projectTypeKey).toBeNull();
      expect(res).toMatchObject({ startAt: 0, maxResults: 100, total: 3, isLast: true });
    });

    it('uses response paging values and defaults when no options', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue(validAccount());
      mockedAxios.get.mockResolvedValue({ data: { startAt: 5, maxResults: 10, total: 99, isLast: false } });
      const res = await svc.listAvailableProjects('u');
      expect(mockedAxios.get.mock.calls[0][0]).not.toContain('query=');
      expect(res).toEqual({ items: [], startAt: 5, maxResults: 10, total: 99, isLast: false });
    });

    it('clamps negative maxResults to 1 and treats 0 as the default', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue(validAccount());
      mockedAxios.get.mockResolvedValue({ data: {} });
      await svc.listAvailableProjects('u', { maxResults: -3, query: '   ' });
      expect(mockedAxios.get.mock.calls[0][0]).toContain('maxResults=1&');
      await svc.listAvailableProjects('u', { maxResults: 0 });
      expect(mockedAxios.get.mock.calls[1][0]).toContain('maxResults=50&');
    });
  });

  describe('connection status / disconnect / base url', () => {
    it('reports connected state', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce(null);
      expect(await svc.getConnectionStatus('u')).toEqual({ connected: true });
      expect(await svc.getConnectionStatus('u')).toEqual({ connected: false });
    });

    it('disconnects', async () => {
      const { svc, repo } = setup();
      await svc.disconnect('u');
      expect(repo.deleteByUserId).toHaveBeenCalledWith('u');
    });

    it('builds base url', () => {
      expect(setup().svc.getApiBaseUrl('abc')).toBe('https://api.atlassian.com/ex/jira/abc/rest/api/3');
    });
  });

  describe('getValidAccessToken', () => {
    it('throws when not connected', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue(null);
      await expect(svc.getValidAccessToken('u')).rejects.toThrow('Jira not connected');
    });

    it('returns decrypted token with siteUrl when not near expiry', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: encrypt('tok', SECRET),
        refreshToken: 'r',
        expiresAt: new Date(Date.now() + 10 * 60_000),
        cloudId: 'cl',
        siteUrl: 'https://s',
      });
      expect(await svc.getValidAccessToken('u')).toEqual({ accessToken: 'tok', cloudId: 'cl', siteUrl: 'https://s' });
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('refreshes tokens when within the expiry buffer', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: encrypt('old', SECRET),
        refreshToken: encrypt('oldrt', SECRET),
        expiresAt: new Date(Date.now() + 30_000),
        cloudId: 'cl',
        siteUrl: null,
      });
      mockedAxios.post.mockResolvedValue({ data: { access_token: 'new', refresh_token: 'newrt', expires_in: 100 } });
      const res = await svc.getValidAccessToken('u');
      expect(res).toEqual({ accessToken: 'new', cloudId: 'cl', siteUrl: undefined });
      expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'oldrt' });
      const args = repo.updateTokens.mock.calls[0];
      expect(args[0]).toBe('u');
      expect(decrypt(args[1], SECRET)).toBe('new');
      expect(decrypt(args[2], SECRET)).toBe('newrt');
      expect(args[3]).toBeInstanceOf(Date);
    });

    it('keeps the existing refresh token when the response omits one', async () => {
      const { svc, repo } = setup();
      const encRt = encrypt('oldrt', SECRET);
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: 'x',
        refreshToken: encRt,
        expiresAt: new Date(Date.now() - 1000),
        cloudId: 'cl',
      });
      mockedAxios.post.mockResolvedValue({ data: { access_token: 'n', expires_in: 10 } });
      await svc.getValidAccessToken('u');
      const args = repo.updateTokens.mock.calls[0];
      expect(args[2]).toBe(encRt);
      expect(decrypt(args[1], SECRET)).toBe('n');
    });

    it('persists and returns a changed cloudId when the refresh response includes one', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: 'x',
        refreshToken: encrypt('rt', SECRET),
        expiresAt: new Date(Date.now() - 1000),
        cloudId: 'old-cloud',
      });
      mockedAxios.post.mockResolvedValue({
        data: { access_token: 'n', refresh_token: 'r2', expires_in: 10, cloud_id: ' new-cloud ' },
      });
      const res = await svc.getValidAccessToken('u');
      expect(res.cloudId).toBe('new-cloud');
      expect(repo.updateTokens).not.toHaveBeenCalled();
      const [uid, data] = repo.upsertAccount.mock.calls[0];
      expect(uid).toBe('u');
      expect(data.cloudId).toBe('new-cloud');
      expect(decrypt(data.refreshToken, SECRET)).toBe('r2');
    });

    it('uses updateTokens when the returned cloudId is unchanged', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: 'x',
        refreshToken: encrypt('rt', SECRET),
        expiresAt: new Date(Date.now() - 1000),
        cloudId: 'cl',
      });
      mockedAxios.post.mockResolvedValue({
        data: { access_token: 'n', refresh_token: 'r2', expires_in: 10, cloud_id: 'cl' },
      });
      await svc.getValidAccessToken('u');
      expect(repo.updateTokens).toHaveBeenCalled();
      expect(repo.upsertAccount).not.toHaveBeenCalled();
    });

    it('fails closed on refresh when TOKEN_ENCRYPTION_SECRET is missing', async () => {
      const { svc, repo } = setup({ TOKEN_ENCRYPTION_SECRET: undefined });
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: 'x',
        refreshToken: 'y',
        expiresAt: new Date(Date.now() + 3600_000),
        cloudId: 'cl',
      });
      await expect(svc.getValidAccessToken('u')).rejects.toThrow(/TOKEN_ENCRYPTION_SECRET/);
    });

    it('refreshes when already expired and returns siteUrl', async () => {
      const { svc, repo } = setup();
      repo.findAccountByUserId.mockResolvedValue({
        accessToken: 'x',
        refreshToken: encrypt('rt', SECRET),
        expiresAt: new Date(Date.now() - 1000),
        cloudId: 'cl',
        siteUrl: 'https://s',
      });
      mockedAxios.post.mockResolvedValue({ data: { access_token: 'n', refresh_token: 'r2', expires_in: 1 } });
      expect((await svc.getValidAccessToken('u')).siteUrl).toBe('https://s');
    });
  });
});
