import axios from 'axios';
import { DeveloperActivitySyncService } from './developer-activity-sync.service';
import { GithubApiClient } from '../integrations/github/github.client';
import { createMockPrisma } from '../prisma/testing/mock-prisma';
import { AppException } from '../common/errors/app.exception';

jest.mock('axios');
jest.mock('../integrations/github/github.client');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const MockClient = GithubApiClient as unknown as jest.Mock;

describe('DeveloperActivitySyncService', () => {
  const setup = () => {
    const activityRepo = { upsert: jest.fn().mockResolvedValue(undefined) };
    const projectRepo = { findById: jest.fn() };
    const githubService = { getValidAccessToken: jest.fn().mockResolvedValue('gh-tok') };
    const jiraService = {
      getValidAccessToken: jest.fn().mockResolvedValue({ accessToken: 'jt', cloudId: 'cloud' }),
      getApiBaseUrl: jest.fn().mockReturnValue('https://jira/api'),
    };
    const { prisma, service } = createMockPrisma();
    const svc = new DeveloperActivitySyncService(
      activityRepo as never,
      projectRepo as never,
      service,
      githubService as never,
      jiraService as never,
    );
    return { svc, activityRepo, projectRepo, githubService, jiraService, prisma };
  };

  const allowOwner = (s: ReturnType<typeof setup>) =>
    s.prisma.project.findUnique.mockResolvedValue({ ownerId: 'owner', members: [] });

  beforeEach(() => jest.clearAllMocks());

  describe('access control', () => {
    it('404 when the project does not exist', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue(null);
      await expect(s.svc.syncGitHubActivity('p', 'u')).rejects.toMatchObject({
        status: 404,
      });
    });

    it('403 for non-owner non-member', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ ownerId: 'x', members: [] });
      const err = await s.svc.syncJiraActivity('p', 'u').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.getStatus()).toBe(403);
    });

    it('allows active members', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue({ ownerId: 'x', members: [{ id: 'm' }] });
      s.projectRepo.findById.mockResolvedValue({ githubRepoUrl: '' });
      expect(await s.svc.syncGitHubActivity('p', 'u')).toEqual({ commits: 0, prs: 0 });
    });
  });

  describe('syncGitHubActivity', () => {
    it('returns zeros when repo or project is missing', async () => {
      const s = setup();
      allowOwner(s);
      s.projectRepo.findById.mockResolvedValueOnce(null);
      expect(await s.svc.syncGitHubActivity('p', 'owner')).toEqual({ commits: 0, prs: 0 });
      s.projectRepo.findById.mockResolvedValueOnce({ githubRepoUrl: '  ' });
      expect(await s.svc.syncGitHubActivity('p', 'owner')).toEqual({ commits: 0, prs: 0 });
    });

    it('aggregates commits per user/day and upserts PR activity', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        'members' in args.select
          ? { ownerId: 'owner', members: [] }
          : {
              owner: {
                id: 'owner',
                githubUsername: null,
                githubAccount: { username: 'Ownerlogin' },
              },
            },
      );
      s.prisma.projectMember.findMany.mockResolvedValue([
        { user: { id: 'u2', githubUsername: 'Dev2', githubAccount: null } },
        { user: null },
        { user: { id: 'u3', githubUsername: null, githubAccount: null } },
        { user: { id: 'u4', email: 'U4@Example.com', githubUsername: null, githubAccount: { username: 'dev4' } } },
        { user: { id: 'a:b', email: 'colon@example.com', githubUsername: null, githubAccount: null } },
      ]);
      s.projectRepo.findById.mockResolvedValue({
        ownerId: 'owner',
        githubRepoUrl: 'https://github.com/acme/app',
      });
      const getCommits = jest.fn().mockResolvedValue([
        { author: { login: 'dev2' }, commit: { author: { date: '2024-05-01T10:00:00Z', email: 'e' }, committer: { date: 'x' } } },
        { author: { login: 'DEV2' }, commit: { author: { date: '2024-05-01T12:00:00Z', email: 'e' }, committer: { date: 'x' } } },
        { author: { login: 'ownerlogin' }, commit: { author: { date: '2024-05-02T12:00:00Z', email: 'e' }, committer: { date: 'x' } } },
        // no login: matched by member email (case-insensitive), committer date
        { author: null, commit: { author: { email: 'u4@example.com' }, committer: { date: '2024-05-03T01:00:00Z' } } },
        // an email equal to another member's *login* must NOT match as a login
        { author: null, commit: { author: { email: 'dev2' }, committer: { date: '2024-05-03T01:00:00Z' } } },
        // user id containing ':' must survive aggregation intact
        { author: null, commit: { author: { email: 'colon@example.com', date: '2024-05-04T10:00:00Z' }, committer: { date: 'x' } } },
        // unmapped
        { author: { login: 'stranger' }, commit: { author: { date: '2024-05-03T00:00:00Z', email: 'e' }, committer: { date: 'x' } } },
        // no login or email
        { author: null, commit: { author: { email: '' }, committer: { date: '2024-05-03T00:00:00Z' } } },
      ]);
      MockClient.mockImplementation(() => ({ getCommits }));
      s.prisma.pullRequest.findMany.mockResolvedValue([
        { githubId: BigInt(1), title: 'Open', author: 'DEV2', state: 'OPEN', prCreatedAt: new Date('2024-01-01'), prUpdatedAt: new Date('2024-02-01') },
        { githubId: BigInt(2), title: 'Done', author: 'nobody', state: 'CLOSED', prCreatedAt: new Date('2024-01-01'), prUpdatedAt: new Date('2024-02-01') },
      ]);

      const res = await s.svc.syncGitHubActivity('p', 'owner');

      expect(res).toEqual({ commits: 4, prs: 2 });
      expect(s.githubService.getValidAccessToken).toHaveBeenCalledWith('owner');
      expect(getCommits).toHaveBeenCalledWith('acme', 'app', {
        since: expect.any(String),
        per_page: 100,
      });
      const calls = s.activityRepo.upsert.mock.calls.map((c) => c[0]);
      expect(calls).toContainEqual(
        expect.objectContaining({
          userId: 'u2',
          type: 'commit_count',
          externalId: 'commit_agg:p:u2:2024-05-01',
          metadata: { count: 2, repo: 'acme/app' },
          occurredAt: new Date('2024-05-01'),
        }),
      );
      expect(calls.filter((c) => c.type === 'commit_count').map((c) => c.userId).sort()).toEqual([
        'a:b',
        'owner',
        'u2',
        'u4',
      ]);
      expect(calls).toContainEqual(
        expect.objectContaining({ userId: 'a:b', externalId: 'commit_agg:p:a:b:2024-05-04' }),
      );
      expect(calls).toContainEqual(
        expect.objectContaining({
          type: 'pr_opened',
          externalId: 'pr:1',
          userId: 'u2',
          occurredAt: new Date('2024-01-01'),
        }),
      );
      expect(calls).toContainEqual(
        expect.objectContaining({
          type: 'pr_merged',
          externalId: 'pr:2',
          userId: null,
          occurredAt: new Date('2024-02-01'),
        }),
      );
    });

    it('handles owner without github login and missing owner row', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        'members' in args.select
          ? { ownerId: 'owner', members: [] }
          : { owner: { id: 'owner', githubUsername: null, githubAccount: null } },
      );
      s.prisma.projectMember.findMany.mockResolvedValue([]);
      s.projectRepo.findById.mockResolvedValue({ ownerId: 'o', githubRepoUrl: 'https://github.com/a/b' });
      MockClient.mockImplementation(() => ({ getCommits: jest.fn().mockResolvedValue([]) }));
      s.prisma.pullRequest.findMany.mockResolvedValue([]);
      expect(await s.svc.syncGitHubActivity('p', 'owner')).toEqual({ commits: 0, prs: 0 });

      s.prisma.project.findUnique.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        'members' in args.select ? { ownerId: 'owner', members: [] } : null,
      );
      expect(await s.svc.syncGitHubActivity('p', 'owner')).toEqual({ commits: 0, prs: 0 });
    });
  });

  describe('syncJiraActivity', () => {
    const jiraProject = (extra: Record<string, unknown> = {}) => ({
      ownerId: 'owner',
      jiraProjectKey: 'SEAM',
      jiraLastActivitySyncAt: null,
      ...extra,
    });

    const arrange = (project = jiraProject()) => {
      const s = setup();
      s.prisma.project.findUnique.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        'members' in args.select
          ? { ownerId: 'owner', members: [] }
          : { ownerId: 'owner' },
      );
      s.projectRepo.findById.mockResolvedValue(project);
      s.prisma.projectMember.findMany.mockResolvedValue([{ userId: 'u2' }, { userId: null }]);
      s.prisma.jiraAccount.findMany.mockResolvedValue([
        { userId: 'owner', accountId: 'acc-owner' },
        { userId: 'u2', accountId: 'acc-2' },
        { userId: 'u3', accountId: null },
      ]);
      return s;
    };

    it('returns zeros when no jira project key', async () => {
      const s = setup();
      allowOwner(s);
      s.projectRepo.findById.mockResolvedValueOnce(null);
      expect(await s.svc.syncJiraActivity('p', 'owner')).toEqual({ activities: 0, issuesScanned: 0 });
      s.projectRepo.findById.mockResolvedValueOnce({ jiraProjectKey: ' ' });
      expect(await s.svc.syncJiraActivity('p', 'owner')).toEqual({ activities: 0, issuesScanned: 0 });
    });

    it('syncs created, changelog, comments and worklogs; updates last-sync', async () => {
      const s = arrange();
      const from = '2024-01-01T00:00:00Z';
      const to = '2024-12-31T00:00:00Z';
      mockedAxios.get.mockImplementation(async (url: string) => {
        if (url.endsWith('/search')) {
          return {
            data: {
              issues: [
                { key: 'S-1', fields: { summary: 'One', created: '2024-03-01T00:00:00Z', reporter: { accountId: 'acc-2' } } },
                { key: 'S-2', fields: { created: '2023-01-01T00:00:00Z' } }, // before window
                { key: 'S-3' }, // no fields at all
                { key: 'S-4', fields: { created: '2024-04-01T00:00:00Z' } }, // no reporter
              ],
            },
          };
        }
        if (url.endsWith('/changelog')) {
          return {
            data: {
              values: [
                {
                  id: 'h1',
                  created: '2024-03-02T00:00:00Z',
                  author: { accountId: 'acc-owner' },
                  items: [
                    { field: 'status', fromString: 'A', toString: 'B' },
                    { field: 'summary' }, // ignored
                    { field: 'assignee' },
                  ],
                },
                { id: 'h2', created: '2020-01-01T00:00:00Z', items: [{ field: 'status' }] }, // outside window
                { id: 'h3', created: '2024-03-03T00:00:00Z', items: [{ field: 'status' }] }, // no author
              ],
              isLast: true,
            },
          };
        }
        if (url.endsWith('/comment')) {
          return {
            data: {
              comments: [
                { id: 'c1', created: '2024-03-02T00:00:00Z', author: { accountId: 'acc-2', displayName: 'Two' } },
                { id: 'c2' }, // no created
                { id: 'c3', created: '2030-01-01T00:00:00Z' }, // after window
                { id: 'c4', created: '2024-03-02T00:00:00Z' }, // no author
              ],
            },
          };
        }
        return {
          data: {
            worklogs: [
              { id: 'w1', started: '2024-03-02T00:00:00Z', author: { accountId: 'acc-2' }, timeSpentSeconds: 60 },
              { id: 'w2' },
              { id: 'w3', started: '2001-01-01T00:00:00Z' },
              { id: 'w4', started: '2024-03-02T00:00:00Z' },
            ],
          },
        };
      });

      const res = await s.svc.syncJiraActivity('p', 'owner', { fromDate: from, toDate: to });

      expect(res.issuesScanned).toBe(4);
      // created: 2, per issue changelog 3 (S-1..S-4 = 12), comments 2 each (8), worklogs 2 each (8)
      expect(res.activities).toBe(2 + 12 + 8 + 8);
      const searchCall = mockedAxios.get.mock.calls.find((c) => (c[0] as string).endsWith('/search'));
      expect((searchCall![1] as { params: { jql: string } }).params.jql).toBe(
        'project = SEAM AND updated >= "2024-01-01" AND updated <= "2024-12-31" ORDER BY updated DESC',
      );
      const upserts = s.activityRepo.upsert.mock.calls.map((c) => c[0]);
      expect(upserts).toContainEqual(
        expect.objectContaining({
          source: 'JIRA',
          type: 'jira_issue_created',
          externalId: 'jira:created:S-1',
          userId: 'u2',
          title: 'S-1: One',
        }),
      );
      expect(upserts).toContainEqual(
        expect.objectContaining({
          type: 'jira_status_change',
          externalId: 'jira:S-1:h1:status',
          userId: 'owner',
          metadata: { issueKey: 'S-1', field: 'status', from: 'A', to: 'B' },
        }),
      );
      expect(upserts).toContainEqual(expect.objectContaining({ type: 'jira_assignee_change' }));
      expect(upserts).toContainEqual(
        expect.objectContaining({ type: 'jira_comment', externalId: 'jira:comment:S-1:c1', userId: 'u2' }),
      );
      expect(upserts).toContainEqual(
        expect.objectContaining({ type: 'jira_worklog', externalId: 'jira:worklog:S-1:w1', userId: 'u2' }),
      );
      expect(upserts).toContainEqual(expect.objectContaining({ title: 'S-3: S-3' }));
      expect(s.prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'p' },
        data: { jiraLastActivitySyncAt: expect.any(Date) },
      });
    });

    it('paginates issues until maxIssues and caps final page size', async () => {
      const s = arrange(jiraProject({ jiraLastActivitySyncAt: new Date('2024-01-01') }));
      const issue = (k: string) => ({ key: k });
      mockedAxios.get.mockImplementation(async (url: string, cfg?: unknown) => {
        if (url.endsWith('/search')) {
          const { startAt, maxResults } = (cfg as { params: { startAt: number; maxResults: number } }).params;
          if (startAt >= 120) return { data: {} };
          return { data: { issues: Array.from({ length: maxResults }, (_, i) => issue(`K-${startAt + i}`)) } };
        }
        return { data: { values: [], comments: [], worklogs: [] } };
      });
      const res = await s.svc.syncJiraActivity('p', 'owner', { maxIssues: 120 });
      // pages: 50, 50, 20 (final page sized to the remaining budget)
      expect(res.issuesScanned).toBe(120);
      const searches = mockedAxios.get.mock.calls.filter((c) => (c[0] as string).endsWith('/search'));
      expect(searches).toHaveLength(3);
    });

    it('stops when a page is shorter than requested', async () => {
      const s = arrange();
      mockedAxios.get.mockImplementation(async (url: string) =>
        url.endsWith('/search')
          ? { data: { issues: [{ key: 'A-1' }] } }
          : { data: {} },
      );
      const res = await s.svc.syncJiraActivity('p', 'owner');
      expect(res).toEqual({ activities: 0, issuesScanned: 1 });
    });

    it('stops on empty issue page', async () => {
      const s = arrange();
      mockedAxios.get.mockResolvedValue({ data: { issues: [] } });
      expect(await s.svc.syncJiraActivity('p', 'owner')).toEqual({ activities: 0, issuesScanned: 0 });
      expect(s.prisma.project.update).toHaveBeenCalled();
    });

    it('swallows changelog/comment/worklog fetch errors', async () => {
      const s = arrange();
      mockedAxios.get.mockImplementation(async (url: string) => {
        if (url.endsWith('/search')) return { data: { issues: [{ key: 'A-1' }] } };
        throw new Error('403');
      });
      expect(await s.svc.syncJiraActivity('p', 'owner')).toEqual({ activities: 0, issuesScanned: 1 });
    });

    it('propagates search errors', async () => {
      const s = arrange();
      mockedAxios.get.mockRejectedValue(new Error('jira down'));
      await expect(s.svc.syncJiraActivity('p', 'owner')).rejects.toThrow('jira down');
      expect(s.prisma.project.update).not.toHaveBeenCalled();
    });

    it('paginates changelog until empty / not last, without isLast flag', async () => {
      const s = arrange();
      const full = Array.from({ length: 100 }, (_, i) => ({
        id: `h${i}`,
        created: new Date().toISOString(),
        items: [{ field: 'status' }],
      }));
      let page = 0;
      mockedAxios.get.mockImplementation(async (url: string) => {
        if (url.endsWith('/search')) return { data: { issues: [{ key: 'A-1' }] } };
        if (url.endsWith('/changelog')) {
          page++;
          if (page === 1) return { data: { values: full } }; // 100 -> not last
          return { data: { values: [], isLast: false } }; // empty -> break
        }
        return { data: {} };
      });
      const res = await s.svc.syncJiraActivity('p', 'owner');
      expect(res.activities).toBe(100);
      expect(page).toBe(2);
    });

    it('handles changelog response without values', async () => {
      const s = arrange();
      mockedAxios.get.mockImplementation(async (url: string) => {
        if (url.endsWith('/search')) return { data: { issues: [{ key: 'A-1' }] } };
        if (url.endsWith('/changelog')) return { data: {} };
        return { data: {} };
      });
      expect(await s.svc.syncJiraActivity('p', 'owner')).toEqual({ activities: 0, issuesScanned: 1 });
    });

    it('builds account map as empty when project row vanishes', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        'members' in args.select ? { ownerId: 'owner', members: [] } : null,
      );
      s.projectRepo.findById.mockResolvedValue(jiraProject());
      mockedAxios.get.mockResolvedValue({ data: { issues: [] } });
      expect(await s.svc.syncJiraActivity('p', 'owner')).toEqual({ activities: 0, issuesScanned: 0 });
      expect(s.prisma.jiraAccount.findMany).not.toHaveBeenCalled();
    });
  });
});
