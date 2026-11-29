import { BlockerDetectionService } from './blocker-detection.service';
import { createMockPrisma } from '../../prisma/testing/mock-prisma';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

function pr(over: Record<string, unknown> = {}) {
  return {
    id: 'pr1',
    githubId: 42,
    title: 'Fix',
    state: 'OPEN',
    draft: false,
    prCreatedAt: daysAgo(0),
    prUpdatedAt: daysAgo(0),
    requestedReviewerLogins: ['bob'],
    ...over,
  };
}

describe('BlockerDetectionService', () => {
  const setup = (prs: unknown[], existing: { type: string }[] = [], ownerId: string | null = 'owner') => {
    const githubRepo = {
      findPullRequestsByProjectId: jest.fn().mockResolvedValue(prs),
      replaceBlockersForPullRequest: jest.fn().mockResolvedValue(undefined),
    };
    const notification = { notify: jest.fn().mockResolvedValue({}) };
    const { prisma, service } = createMockPrisma();
    prisma.project.findUnique.mockResolvedValue(ownerId ? { ownerId } : null);
    prisma.blocker.findMany.mockResolvedValue(existing);
    const svc = new BlockerDetectionService(githubRepo as never, notification as never, service);
    return { githubRepo, notification, svc };
  };
  const typesFor = (githubRepo: { replaceBlockersForPullRequest: jest.Mock }) =>
    githubRepo.replaceBlockersForPullRequest.mock.calls[0][2].map((b: { type: string }) => b.type);

  it('flags nothing for a fresh PR with reviewers', async () => {
    const { githubRepo, notification, svc } = setup([pr()]);
    await svc.detectForProject('p');
    expect(githubRepo.replaceBlockersForPullRequest).toHaveBeenCalledWith('pr1', 'p', []);
    expect(notification.notify).not.toHaveBeenCalled();
  });

  it('ignores PRs that are not open (and clears their blockers)', async () => {
    const { githubRepo, svc } = setup([pr({ state: 'MERGED', prUpdatedAt: daysAgo(30) })]);
    await svc.detectForProject('p');
    expect(typesFor(githubRepo)).toEqual([]);
  });

  it('flags STALE_PR and WAITING_REVIEW for old PRs with reviewers', async () => {
    const { githubRepo, svc } = setup([pr({ prUpdatedAt: daysAgo(4) })]);
    await svc.detectForProject('p');
    expect(typesFor(githubRepo)).toEqual(['STALE_PR', 'WAITING_REVIEW']);
  });

  it('flags NO_REVIEWERS when reviewers are missing or null', async () => {
    for (const logins of [[], null]) {
      const { githubRepo, svc } = setup([pr({ requestedReviewerLogins: logins })]);
      await svc.detectForProject('p');
      expect(typesFor(githubRepo)).toEqual(['NO_REVIEWERS']);
    }
  });

  it('flags DRAFT_TOO_LONG for drafts open 5+ days', async () => {
    const { githubRepo, svc } = setup([pr({ draft: true, prCreatedAt: daysAgo(6) })]);
    await svc.detectForProject('p');
    expect(typesFor(githubRepo)).toEqual(['DRAFT_TOO_LONG']);
  });

  it('notifies the owner only about newly detected blockers', async () => {
    const { notification, svc } = setup(
      [pr({ prUpdatedAt: daysAgo(4) })],
      [{ type: 'STALE_PR' }],
    );
    await svc.detectForProject('p');
    expect(notification.notify).toHaveBeenCalledTimes(1);
    const arg = notification.notify.mock.calls[0][0];
    expect(arg).toMatchObject({ userId: 'owner', type: 'blocker_detected' });
    expect(arg.body).toContain('Review requested');
    expect(arg.body).not.toContain('no recent activity');
    expect(arg.metadata).toEqual({ projectId: 'p', pullRequestId: 'pr1', githubId: 42 });
  });

  it('does not notify when there is no owner, and swallows notification errors', async () => {
    const noOwner = setup([pr({ requestedReviewerLogins: [] })], [], null);
    await noOwner.svc.detectForProject('p');
    expect(noOwner.notification.notify).not.toHaveBeenCalled();

    const failing = setup([pr({ requestedReviewerLogins: [] })]);
    failing.notification.notify.mockRejectedValue(new Error('smtp'));
    await expect(failing.svc.detectForProject('p')).resolves.toBeUndefined();
  });
});
