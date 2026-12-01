import { DeveloperActivityController } from './developer-activity.controller';

describe('DeveloperActivityController', () => {
  const setup = () => {
    const activity = {
      getActivityFeed: jest.fn().mockResolvedValue('feed'),
      getChartData: jest.fn().mockResolvedValue('chart'),
    };
    const sync = {
      syncGitHubActivity: jest.fn().mockResolvedValue('gh'),
      syncJiraActivity: jest.fn().mockResolvedValue('jira'),
    };
    return { activity, sync, ctrl: new DeveloperActivityController(activity as never, sync as never) };
  };
  const user = { userId: 'u1' } as never;

  it('getFeed applies defaults', async () => {
    const s = setup();
    expect(await s.ctrl.getFeed('p1', user, { source: 'github' } as never)).toBe('feed');
    expect(s.activity.getActivityFeed).toHaveBeenCalledWith('p1', user, {
      source: 'github', userId: undefined, fromDate: undefined, toDate: undefined, page: 1, limit: 50,
    });
  });

  it('getFeed passes explicit values', async () => {
    const s = setup();
    await s.ctrl.getFeed('p1', user, { userId: 'x', fromDate: 'a', toDate: 'b', page: 2, limit: 5 } as never);
    expect(s.activity.getActivityFeed).toHaveBeenCalledWith('p1', user, {
      source: undefined, userId: 'x', fromDate: 'a', toDate: 'b', page: 2, limit: 5,
    });
  });

  it('getCharts defaults groupBy to day', async () => {
    const s = setup();
    expect(await s.ctrl.getCharts('p1', user, { userId: 'x' } as never)).toBe('chart');
    expect(s.activity.getChartData).toHaveBeenCalledWith('p1', user, {
      fromDate: undefined, toDate: undefined, groupBy: 'day', userId: 'x',
    });
    await s.ctrl.getCharts('p1', user, { groupBy: 'week' } as never);
    expect(s.activity.getChartData).toHaveBeenLastCalledWith('p1', user, {
      fromDate: undefined, toDate: undefined, groupBy: 'week', userId: undefined,
    });
  });

  it('syncGitHub delegates with user id', async () => {
    const s = setup();
    expect(await s.ctrl.syncGitHub('p1', user)).toBe('gh');
    expect(s.sync.syncGitHubActivity).toHaveBeenCalledWith('p1', 'u1');
  });

  it('syncJira delegates with query', async () => {
    const s = setup();
    const q = { fullSync: true } as never;
    expect(await s.ctrl.syncJira('p1', user, q)).toBe('jira');
    expect(s.sync.syncJiraActivity).toHaveBeenCalledWith('p1', 'u1', q);
  });
});
