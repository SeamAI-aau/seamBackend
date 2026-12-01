import { MeetingController } from './meeting.controller';

describe('MeetingController', () => {
  const svc = {
    uploadMeeting: jest.fn().mockReturnValue('up'),
    listByProject: jest.fn().mockReturnValue('list'),
    getByIdWithDetails: jest.fn().mockReturnValue('detail'),
    deleteMeeting: jest.fn().mockReturnValue('del'),
  };
  const ctrl = new MeetingController(svc as never);
  const user = { userId: 'u1' } as never;

  it('upload delegates with uploaded file', () => {
    const file = { originalname: 'a.mp3' } as never;
    expect(ctrl.upload('p1', user, file)).toBe('up');
    expect(svc.uploadMeeting).toHaveBeenCalledWith('p1', 'u1', file);
  });

  it('listByProject applies pagination defaults and overrides', () => {
    expect(ctrl.listByProject('p1', user, {} as never)).toBe('list');
    expect(svc.listByProject).toHaveBeenLastCalledWith('p1', 'u1', 1, 20);
    ctrl.listByProject('p1', user, { page: 2, limit: 7 } as never);
    expect(svc.listByProject).toHaveBeenLastCalledWith('p1', 'u1', 2, 7);
  });

  it('getByIdWithDetails', () => {
    expect(ctrl.getByIdWithDetails('p1', 'm1', user)).toBe('detail');
    expect(svc.getByIdWithDetails).toHaveBeenCalledWith('p1', 'm1', 'u1');
  });

  it('deleteMeeting', () => {
    expect(ctrl.deleteMeeting('p1', 'm1', user)).toBe('del');
    expect(svc.deleteMeeting).toHaveBeenCalledWith('p1', 'm1', 'u1');
  });
});
