import { UserController } from './user.controller';

describe('UserController', () => {
  const setup = () => {
    const svc = {
      getMe: jest.fn().mockResolvedValue('me'),
      getMyInvitations: jest.fn().mockResolvedValue('inv'),
      updateProfile: jest.fn().mockResolvedValue('upd'),
      uploadVoiceSample: jest.fn().mockResolvedValue('voice'),
      uploadAvatar: jest.fn().mockResolvedValue('avatar'),
      streamVoiceSample: jest.fn().mockResolvedValue('stream'),
      getDevelopers: jest.fn().mockResolvedValue('devs'),
      getOwnedProjects: jest.fn().mockResolvedValue('owned'),
      transferOwnership: jest.fn().mockResolvedValue('xfer'),
      leaveProject: jest.fn().mockResolvedValue('left'),
      deleteAccount: jest.fn().mockResolvedValue('gone'),
    };
    return { svc, ctrl: new UserController(svc as never) };
  };
  const user = { userId: 'u1', role: 'SCRUM_MASTER' } as never;

  it('getMe / getMyInvitations / getOwnedProjects use user id', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.getMe(user)).toBe('me');
    expect(svc.getMe).toHaveBeenCalledWith('u1');
    expect(await ctrl.getMyInvitations(user)).toBe('inv');
    expect(svc.getMyInvitations).toHaveBeenCalledWith('u1');
    expect(await ctrl.getOwnedProjects(user)).toBe('owned');
    expect(svc.getOwnedProjects).toHaveBeenCalledWith('u1');
  });

  it('updateMe passes body', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.updateMe(user, { name: 'N' } as never)).toBe('upd');
    expect(svc.updateProfile).toHaveBeenCalledWith('u1', { name: 'N' });
  });

  it('uploads pass the file', async () => {
    const { svc, ctrl } = setup();
    const file = { originalname: 'a.mp3' } as never;
    expect(await ctrl.uploadVoiceSample(user, file)).toBe('voice');
    expect(svc.uploadVoiceSample).toHaveBeenCalledWith('u1', file);
    expect(await ctrl.uploadAvatar(user, file)).toBe('avatar');
    expect(svc.uploadAvatar).toHaveBeenCalledWith('u1', file);
  });

  it('streamMyVoiceSample passes res', async () => {
    const { svc, ctrl } = setup();
    const res = {} as never;
    expect(await ctrl.streamMyVoiceSample(user, res)).toBe('stream');
    expect(svc.streamVoiceSample).toHaveBeenCalledWith('u1', res);
  });

  it('getDevelopers applies pagination defaults and explicit values', async () => {
    const { svc, ctrl } = setup();
    await ctrl.getDevelopers(user, {} as never);
    expect(svc.getDevelopers).toHaveBeenCalledWith(user, 1, 20);
    await ctrl.getDevelopers(user, { page: 3, limit: 5 } as never);
    expect(svc.getDevelopers).toHaveBeenLastCalledWith(user, 3, 5);
  });

  it('transferOwnership, leaveProject, deleteAccount', async () => {
    const { svc, ctrl } = setup();
    expect(await ctrl.transferOwnership(user, { projectId: 'p', newOwnerUserId: 'n' })).toBe('xfer');
    expect(svc.transferOwnership).toHaveBeenCalledWith('u1', 'p', 'n');
    expect(await ctrl.leaveProject(user, 'p')).toBe('left');
    expect(svc.leaveProject).toHaveBeenCalledWith('u1', 'p');
    expect(await ctrl.deleteAccount(user, { password: 'pw' })).toBe('gone');
    expect(svc.deleteAccount).toHaveBeenCalledWith('u1', 'pw');
  });
});
