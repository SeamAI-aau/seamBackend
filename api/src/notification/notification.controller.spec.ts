import { NotificationController } from './notification.controller';

describe('NotificationController', () => {
  const setup = () => {
    const svc = {
      getForUser: jest.fn().mockResolvedValue('list'),
      getUnreadCount: jest.fn().mockResolvedValue(4),
      deleteForUser: jest.fn().mockResolvedValue('deleted'),
      markAsRead: jest.fn().mockResolvedValue(true),
      markAllAsRead: jest.fn().mockResolvedValue('all'),
    };
    return { svc, ctrl: new NotificationController(svc as never) };
  };
  const user = { userId: 'u1' } as never;

  it('getMyNotifications applies defaults', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.getMyNotifications(user, { unreadOnly: true, type: 'T' } as never)).toBe('list');
    expect(svc.getForUser).toHaveBeenCalledWith('u1', {
      unreadOnly: true, type: 'T', projectId: undefined, taskId: undefined,
      fromDate: undefined, toDate: undefined, page: 1, limit: 50,
    });
  });

  it('getMyNotifications passes explicit paging', async () => {
    const { svc, ctrl } = setup();
    await ctrl.getMyNotifications(user, { page: 2, limit: 7, projectId: 'p', taskId: 't' } as never);
    expect(svc.getForUser).toHaveBeenCalledWith('u1', expect.objectContaining({ page: 2, limit: 7, projectId: 'p', taskId: 't' }));
  });

  it('getUnreadCount wraps count and omits paging/unreadOnly', async () => {
    const { svc, ctrl } = setup();
    const q = { type: 'T', projectId: 'p', taskId: 't', fromDate: 'a', toDate: 'b', unreadOnly: true, page: 9 };
    expect(await ctrl.getUnreadCount(user, q as never)).toEqual({ count: 4 });
    expect(svc.getUnreadCount).toHaveBeenCalledWith('u1', {
      type: 'T', projectId: 'p', taskId: 't', fromDate: 'a', toDate: 'b',
    });
  });

  it('deleteNotification', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.deleteNotification('n1', user)).toBe('deleted');
    expect(svc.deleteForUser).toHaveBeenCalledWith('n1', 'u1');
  });

  it('markAsRead wraps result', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.markAsRead('n1', user)).toEqual({ success: true });
    expect(svc.markAsRead).toHaveBeenCalledWith('n1', 'u1');
    svc.markAsRead.mockResolvedValue(false);
    expect(await ctrl.markAsRead('n2', user)).toEqual({ success: false });
  });

  it('markAllAsRead', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.markAllAsRead(user)).toBe('all');
    expect(svc.markAllAsRead).toHaveBeenCalledWith('u1');
  });
});
