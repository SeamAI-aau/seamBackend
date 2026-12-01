import axios from 'axios';
import { GithubService } from './github.service';
import { GithubApiClient } from './github.client';
import { encrypt, decrypt } from '../../common/utils/encryption.util';
import { signOAuthState, verifyOAuthState } from '../../common/utils/oauth-state.util';
import { createMockPrisma } from '../../prisma/testing/mock-prisma';

jest.mock('axios');
jest.mock('./github.client');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const MockClient = GithubApiClient as unknown as jest.Mock;

describe('GithubService', () => {
  const setup = (config: Record<string, string> = {}) => {
    const cfg = {
      GITHUB_CLIENT_ID: 'cid',
      GITHUB_CLIENT_SECRET: 'csecret',
      GITHUB_REDIRECT_URI: 'http://localhost/cb',
      TOKEN_ENCRYPTION_SECRET: 'enc-secret',
      JWT_SECRET: 'jwt-secret-for-tests',
      ...config,
    };
    const repo = {
      findAccountByUserId: jest.fn(),
      upsertAccount: jest.fn().mockResolvedValue({}),
      deleteAccountByUserId: jest.fn().mockResolvedValue(undefined),
    };
    const configService = { get: jest.fn((k: string) => cfg[k as keyof typeof cfg]) };
    const { prisma, service } = createMockPrisma();
    const svc = new GithubService(configService as never, repo as never, service);
    return { svc, repo, prisma };
  };

  const stateFor = (userId: string, purpose: 'github' | 'jira' = 'github', secret = 'jwt-secret-for-tests') =>
    signOAuthState(secret, { userId, purpose });

  beforeEach(() => jest.clearAllMocks());

  describe('getAuthorizationUrl', () => {
    it('builds the authorize URL with a signed state bound to the user', () => {
      const { svc } = setup();
      const url = new URL(svc.getAuthorizationUrl('user-1'));
      expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
      expect(url.searchParams.get('client_id')).toBe('cid');
      expect(url.searchParams.get('redirect_uri')).toBe('http://localhost/cb');
      expect(url.searchParams.get('scope')).toBe('read:user repo');
      const state = url.searchParams.get('state')!;
      expect(state).not.toBe('user-1');
      expect(verifyOAuthState('jwt-secret-for-tests', state, 'github')?.userId).toBe('user-1');
    });

    it('falls back to empty strings when config missing', () => {
      const { svc } = setup({ GITHUB_CLIENT_ID: '', GITHUB_REDIRECT_URI: '' });
      const url = new URL(svc.getAuthorizationUrl('u'));
      expect(url.searchParams.get('client_id')).toBe('');
      expect(url.searchParams.get('redirect_uri')).toBe('');
    });
  });

  describe('handleCallback', () => {
    it('exchanges code, encrypts tokens, upserts account and updates user', async () => {
      const s = setup();
      mockedAxios.post.mockResolvedValue({
        data: { access_token: 'at', refresh_token: 'rt' },
      });
      mockedAxios.get.mockResolvedValue({ data: { login: 'octo', avatar_url: 'http://a' } });

      await s.svc.handleCallback('code1', stateFor('user-1'));

      expect(mockedAxios.post).toHaveBeenCalledWith(
        'https://github.com/login/oauth/access_token',
        expect.objectContaining({ client_id: 'cid', client_secret: 'csecret', code: 'code1' }),
        expect.anything(),
      );
      const [uid, data] = s.repo.upsertAccount.mock.calls[0];
      expect(uid).toBe('user-1');
      expect(data.accessToken).not.toBe('at');
      expect(decrypt(data.accessToken, 'enc-secret')).toBe('at');
      expect(decrypt(data.refreshToken, 'enc-secret')).toBe('rt');
      expect(data.username).toBe('octo');
      expect(data.avatarUrl).toBe('http://a');
      expect(s.prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { githubUsername: 'octo' },
      });
    });

    it('handles missing refresh token and login', async () => {
      const s = setup();
      mockedAxios.post.mockResolvedValue({ data: { access_token: 'at' } });
      mockedAxios.get.mockResolvedValue({ data: {} });

      await s.svc.handleCallback('c', stateFor('u'));

      const data = s.repo.upsertAccount.mock.calls[0][1];
      expect(decrypt(data.accessToken, 'enc-secret')).toBe('at');
      expect(data.refreshToken).toBeUndefined();
      expect(data.username).toBeUndefined();
      expect(data.avatarUrl).toBeUndefined();
      expect(s.prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects forged, raw, wrong-purpose, expired or foreign-secret state before any network call', async () => {
      const s = setup();
      const bad = [
        'user-1',
        '',
        stateFor('u', 'jira'),
        stateFor('u', 'github', 'attacker-secret'),
        signOAuthState('jwt-secret-for-tests', { userId: 'u', purpose: 'github' }, { now: 0 }),
      ];
      for (const state of bad) {
        await expect(s.svc.handleCallback('c', state)).rejects.toThrow(/invalid or expired state/);
      }
      expect(mockedAxios.post).not.toHaveBeenCalled();
      expect(s.repo.upsertAccount).not.toHaveBeenCalled();
    });

    it('fails closed when TOKEN_ENCRYPTION_SECRET is missing', async () => {
      const s = setup({ TOKEN_ENCRYPTION_SECRET: '' });
      mockedAxios.post.mockResolvedValue({ data: { access_token: 'at' } });
      mockedAxios.get.mockResolvedValue({ data: {} });
      await expect(s.svc.handleCallback('c', stateFor('u'))).rejects.toThrow(/TOKEN_ENCRYPTION_SECRET/);
      expect(s.repo.upsertAccount).not.toHaveBeenCalled();
    });

    it('tolerates an undefined user response body', async () => {
      const s = setup();
      mockedAxios.post.mockResolvedValue({ data: { access_token: 'at' } });
      mockedAxios.get.mockResolvedValue({ data: undefined });
      await s.svc.handleCallback('c', stateFor('u'));
      expect(s.repo.upsertAccount).toHaveBeenCalled();
      expect(s.prisma.user.update).not.toHaveBeenCalled();
    });

    it('throws when no access token returned', async () => {
      const s = setup();
      mockedAxios.post.mockResolvedValue({ data: { error: 'bad_verification_code' } });
      await expect(s.svc.handleCallback('c', stateFor('u'))).rejects.toThrow(/no access token/);
      expect(s.repo.upsertAccount).not.toHaveBeenCalled();
    });

    it('propagates token exchange errors', async () => {
      const s = setup();
      mockedAxios.post.mockRejectedValue(new Error('network'));
      await expect(s.svc.handleCallback('c', stateFor('u'))).rejects.toThrow('network');
    });
  });

  describe('connection status / disconnect / token', () => {
    it('reports connected state', async () => {
      const s = setup();
      s.repo.findAccountByUserId.mockResolvedValueOnce({ id: 'a' }).mockResolvedValueOnce(null);
      expect(await s.svc.getConnectionStatus('u')).toEqual({ connected: true });
      expect(await s.svc.getConnectionStatus('u')).toEqual({ connected: false });
    });

    it('disconnects', async () => {
      const s = setup();
      await s.svc.disconnect('u');
      expect(s.repo.deleteAccountByUserId).toHaveBeenCalledWith('u');
    });

    it('decrypts the stored token', async () => {
      const s = setup();
      s.repo.findAccountByUserId.mockResolvedValue({ accessToken: encrypt('tok', 'enc-secret') });
      expect(await s.svc.getValidAccessToken('u')).toBe('tok');
    });

    it('fails closed when TOKEN_ENCRYPTION_SECRET is missing', async () => {
      const s = setup({ TOKEN_ENCRYPTION_SECRET: '' });
      s.repo.findAccountByUserId.mockResolvedValue({ accessToken: encrypt('tok', 'the secret') });
      await expect(s.svc.getValidAccessToken('u')).rejects.toThrow(/TOKEN_ENCRYPTION_SECRET/);
    });

    it('throws when not connected', async () => {
      const s = setup();
      s.repo.findAccountByUserId.mockResolvedValue(null);
      await expect(s.svc.getValidAccessToken('u')).rejects.toThrow('GitHub not connected');
    });
  });

  describe('listAvailableRepositories', () => {
    const rawRepos = [
      {
        id: 1,
        full_name: 'acme/Alpha',
        name: 'Alpha',
        html_url: 'https://github.com/acme/Alpha/',
        private: true,
        owner: { login: 'acme' },
        description: 'desc',
      },
      {
        id: 2,
        full_name: 'acme/beta',
        name: 'beta',
        html_url: 'https://github.com/acme/beta',
        private: false,
        owner: { login: 'acme' },
        description: null,
      },
    ];

    const arrange = (hasNext = false) => {
      const s = setup();
      s.repo.findAccountByUserId.mockResolvedValue({ accessToken: encrypt('tok', 'enc-secret') });
      const listUserRepositories = jest.fn().mockResolvedValue({ items: rawRepos, hasNext });
      MockClient.mockImplementation(() => ({ listUserRepositories }));
      return { ...s, listUserRepositories };
    };

    it('maps repos with defaults', async () => {
      const s = arrange(true);
      const res = await s.svc.listAvailableRepositories('u');
      expect(MockClient).toHaveBeenCalledWith('tok');
      expect(s.listUserRepositories).toHaveBeenCalledWith({ perPage: 50, page: 1 });
      expect(res).toMatchObject({ page: 1, perPage: 50, total: 2, isLast: false });
      expect(res.items[0]).toEqual({
        id: 1,
        fullName: 'acme/Alpha',
        name: 'Alpha',
        htmlUrl: 'https://github.com/acme/Alpha',
        private: true,
        ownerLogin: 'acme',
        description: 'desc',
      });
      expect(res.items[1].description).toBeNull();
    });

    it('clamps perPage/page and filters by query', async () => {
      const s = arrange();
      const res = await s.svc.listAvailableRepositories('u', {
        query: '  ALPHA ',
        perPage: 1000,
        page: 0,
      });
      expect(s.listUserRepositories).toHaveBeenCalledWith({ perPage: 100, page: 1 });
      expect(res.items.map((i) => i.id)).toEqual([1]);
      expect(res.isLast).toBe(true);
    });

    it('clamps perPage lower bound', async () => {
      const s = arrange();
      await s.svc.listAvailableRepositories('u', { perPage: -5, page: 3, query: '   ' });
      expect(s.listUserRepositories).toHaveBeenCalledWith({ perPage: 1, page: 3 });
    });
  });
});
