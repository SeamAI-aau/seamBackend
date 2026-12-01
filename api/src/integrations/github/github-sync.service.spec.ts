import { PullRequestState } from '@prisma/client';
import { GithubSyncService } from './github-sync.service';
import { GithubApiClient } from './github.client';

jest.mock('./github.client');
const MockClient = GithubApiClient as unknown as jest.Mock;

describe('GithubSyncService', () => {
  const setup = (config: Record<string, string> = {}) => {
    const githubRepo = {
      upsertPullRequests: jest.fn().mockResolvedValue(undefined),
      findPullRequestsByProjectId: jest.fn().mockResolvedValue([{ id: 'p' }]),
      countPullRequestsByProjectId: jest.fn().mockResolvedValue(45),
      findBlockersByProjectId: jest.fn().mockResolvedValue([]),
      countBlockersByProjectId: jest.fn().mockResolvedValue(0),
    };
    const projectRepo = {
      findById: jest.fn(),
      isOwner: jest.fn(),
      updateProject: jest.fn().mockResolvedValue(undefined),
    };
    const githubService = { getValidAccessToken: jest.fn().mockResolvedValue('tok') };
    const blocker = { detectForProject: jest.fn().mockResolvedValue(undefined) };
    const queue = { enqueueSyncProject: jest.fn() };
    const configService = { get: jest.fn((k: string) => config[k]) };
    const svc = new GithubSyncService(
      githubRepo as never,
      projectRepo as never,
      githubService as never,
      blocker as never,
      queue as never,
      configService as never,
    );
    return { svc, githubRepo, projectRepo, githubService, blocker, queue };
  };

  beforeEach(() => jest.clearAllMocks());

  describe('linkRepo', () => {
    it('throws when project missing', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue(null);
      await expect(s.svc.linkRepo('p', 'https://github.com/a/b', 'o')).rejects.toThrow(
        'Project not found',
      );
    });

    it('throws when not owner', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue({ id: 'p' });
      s.projectRepo.isOwner.mockResolvedValue(false);
      await expect(s.svc.linkRepo('p', 'https://github.com/a/b', 'o')).rejects.toThrow(
        /Only project owner/,
      );
    });

    it('rejects invalid URL without updating', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue({ id: 'p' });
      s.projectRepo.isOwner.mockResolvedValue(true);
      await expect(s.svc.linkRepo('p', 'bogus', 'o')).rejects.toThrow(/Invalid GitHub repo URL/);
      expect(s.projectRepo.updateProject).not.toHaveBeenCalled();
    });

    it('stores trimmed URL without trailing slash', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue({ id: 'p' });
      s.projectRepo.isOwner.mockResolvedValue(true);
      await s.svc.linkRepo('p', ' https://github.com/a/b/ ', 'o');
      expect(s.projectRepo.updateProject).toHaveBeenCalledWith('p', {
        githubRepoUrl: 'https://github.com/a/b',
      });
    });
  });

  describe('syncPullRequestsViaQueue', () => {
    it('runs inline when queues are disabled', async () => {
      const s = setup({ DISABLE_QUEUES: 'true' });
      s.projectRepo.findById.mockResolvedValue(null);
      await expect(s.svc.syncPullRequestsViaQueue('p')).rejects.toThrow('Project not found');
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
    });

    it('enqueues and waits otherwise', async () => {
      const s = setup();
      s.queue.enqueueSyncProject.mockResolvedValue({ synced: 4 });
      expect(await s.svc.syncPullRequestsViaQueue('p')).toEqual({ synced: 4 });
      expect(s.queue.enqueueSyncProject).toHaveBeenCalledWith('p', {
        wait: true,
        waitTimeoutMs: 120_000,
      });
    });

    it('defaults synced to 0', async () => {
      const s = setup();
      s.queue.enqueueSyncProject.mockResolvedValue({});
      expect(await s.svc.syncPullRequestsViaQueue('p')).toEqual({ synced: 0 });
    });
  });

  describe('syncPullRequests', () => {
    it('throws when project missing or has no repo', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValueOnce(null);
      await expect(s.svc.syncPullRequests('p')).rejects.toThrow('Project not found');
      s.projectRepo.findById.mockResolvedValueOnce({ githubRepoUrl: '  ' });
      await expect(s.svc.syncPullRequests('p')).rejects.toThrow(/no GitHub repo/);
      s.projectRepo.findById.mockResolvedValueOnce({ githubRepoUrl: null });
      await expect(s.svc.syncPullRequests('p')).rejects.toThrow(/no GitHub repo/);
    });

    it('fetches, maps, upserts and runs blocker detection', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue({
        ownerId: 'owner',
        githubRepoUrl: 'https://github.com/acme/app',
      });
      const getPullRequests = jest.fn().mockResolvedValue([
        {
          id: 10,
          title: 'A',
          user: { login: 'bob' },
          state: 'open',
          draft: false,
          html_url: 'u1',
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-02T00:00:00Z',
          requested_reviewers: [{ login: 'r1' }, { login: 'r2' }],
        },
        {
          id: 11,
          title: 'B',
          user: null,
          state: 'closed',
          draft: true,
          html_url: 'u2',
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-02T00:00:00Z',
          requested_reviewers: [],
        },
        {
          id: 12,
          title: 'C',
          state: 'open',
          draft: false,
          html_url: 'u3',
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-02T00:00:00Z',
        },
      ]);
      MockClient.mockImplementation(() => ({ getPullRequests }));

      const res = await s.svc.syncPullRequests('p');

      expect(res).toEqual({ synced: 3 });
      expect(s.githubService.getValidAccessToken).toHaveBeenCalledWith('owner');
      expect(MockClient).toHaveBeenCalledWith('tok');
      expect(getPullRequests).toHaveBeenCalledWith('acme', 'app');
      const prs = s.githubRepo.upsertPullRequests.mock.calls[0][1];
      expect(prs[0]).toMatchObject({
        githubId: BigInt(10),
        author: 'bob',
        state: PullRequestState.OPEN,
        requestedReviewerLogins: ['r1', 'r2'],
        prCreatedAt: new Date('2024-01-01T00:00:00Z'),
      });
      expect(prs[1]).toMatchObject({
        author: 'unknown',
        state: PullRequestState.CLOSED,
        draft: true,
        requestedReviewerLogins: undefined,
      });
      expect(prs[2].requestedReviewerLogins).toBeUndefined();
      expect(s.blocker.detectForProject).toHaveBeenCalledWith('p');
    });

    it('does not run blocker detection if the fetch fails', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValue({
        ownerId: 'o',
        githubRepoUrl: 'https://github.com/a/b',
      });
      MockClient.mockImplementation(() => ({
        getPullRequests: jest.fn().mockRejectedValue(new Error('403')),
      }));
      await expect(s.svc.syncPullRequests('p')).rejects.toThrow('403');
      expect(s.blocker.detectForProject).not.toHaveBeenCalled();
    });
  });

  describe('listing', () => {
    it('paginates pull requests', async () => {
      const s = setup();
      const res = await s.svc.getPullRequests('p', 2, 20);
      expect(s.githubRepo.findPullRequestsByProjectId).toHaveBeenCalledWith('p', {
        skip: 20,
        take: 20,
      });
      expect(res).toEqual({ items: [{ id: 'p' }], total: 45, page: 2, limit: 20, totalPages: 3 });
    });

    it('uses defaults and min 1 page for blockers', async () => {
      const s = setup();
      const res = await s.svc.getBlockers('p');
      expect(s.githubRepo.findBlockersByProjectId).toHaveBeenCalledWith('p', {
        skip: 0,
        take: 50,
      });
      expect(res).toMatchObject({ total: 0, totalPages: 1, page: 1, limit: 50 });
    });

    it('pull request defaults', async () => {
      const s = setup();
      const res = await s.svc.getPullRequests('p');
      expect(res).toMatchObject({ page: 1, limit: 20, totalPages: 3 });
    });
  });
});
