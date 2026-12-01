import { ActivityLogController } from './activity-log.controller';

describe('ActivityLogController', () => {
  const setup = () => {
    const svc = {
      getProjectActivity: jest.fn().mockResolvedValue('proj'),
      getMyActivity: jest.fn().mockResolvedValue('mine'),
    };
    return { svc, ctrl: new ActivityLogController(svc as never) };
  };
  const user = { userId: 'u1' } as never;

  it('getProjectActivity maps query and applies pagination defaults', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.getProjectActivity('p1', user, { action: 'X', entityType: 'TASK' } as never)).toBe('proj');
    expect(svc.getProjectActivity).toHaveBeenCalledWith('p1', user, {
      projectId: undefined,
      userId: undefined,
      action: 'X',
      entityType: 'TASK',
      entityId: undefined,
      fromDate: undefined,
      toDate: undefined,
      page: 1,
      limit: 50,
    });
  });

  it('getMyActivity passes explicit filters through', async () => {
    const { svc, ctrl } = setup();
    const q = {
      projectId: 'p', userId: 'u', action: 'a', entityType: 'e', entityId: 'id',
      fromDate: '2026-01-01', toDate: '2026-02-01', page: 3, limit: 10,
    };
    expect(await ctrl.getMyActivity(user, q as never)).toBe('mine');
    expect(svc.getMyActivity).toHaveBeenCalledWith(user, q);
  });
});
