import { ProjectController } from './project.controller';

describe('ProjectController', () => {
  const names = [
    'createProject', 'getUserProjects', 'getProjectDashboard', 'getDeveloperDashboard',
    'getProjectBlockers', 'getProjectConfig', 'getProject', 'updateProject',
    'addMemberByEmail', 'acceptInvite', 'declineInvite', 'removeMember',
    'deleteProject', 'getProjectMembers',
  ];
  const setup = () => {
    const svc: Record<string, jest.Mock> = {};
    names.forEach((n) => (svc[n] = jest.fn().mockResolvedValue(`${n}-result`)));
    return { svc, ctrl: new ProjectController(svc as never) };
  };
  const user = { userId: 'u1' } as never;

  it('createProject passes user object and body', async () => {
    const { svc, ctrl } = setup();
    const body = { name: 'P' } as never;
    expect(await ctrl.createProject(user, body)).toBe('createProject-result');
    expect(svc.createProject).toHaveBeenCalledWith(user, body);
  });

  it('getProjects defaults pagination', async () => {
    const { svc, ctrl } = setup();
    await ctrl.getProjects(user, {} as never);
    expect(svc.getUserProjects).toHaveBeenCalledWith('u1', 1, 20);
    await ctrl.getProjects(user, { page: 2, limit: 9 } as never);
    expect(svc.getUserProjects).toHaveBeenLastCalledWith('u1', 2, 9);
  });

  it('dashboards and blockers pass filters', async () => {
    const { svc, ctrl } = setup();
    const q = { a: 1 } as never;
    expect(await ctrl.getDashboard('p', user, q)).toBe('getProjectDashboard-result');
    expect(svc.getProjectDashboard).toHaveBeenCalledWith('p', 'u1', q);
    await ctrl.getDeveloperDashboard('p', user, q);
    expect(svc.getDeveloperDashboard).toHaveBeenCalledWith('p', 'u1', q);
    await ctrl.getBlockers('p', user, q);
    expect(svc.getProjectBlockers).toHaveBeenCalledWith('p', 'u1', q);
  });

  it('getConfig, getProject, deleteProject', async () => {
    const { svc, ctrl } = setup();
    await ctrl.getConfig('p', user);
    expect(svc.getProjectConfig).toHaveBeenCalledWith('p', 'u1');
    await ctrl.getProject('p', user);
    expect(svc.getProject).toHaveBeenCalledWith('p', 'u1');
    await ctrl.deleteProject('p', user);
    expect(svc.deleteProject).toHaveBeenCalledWith('p', 'u1');
  });

  it('updateProject passes body', async () => {
    const { svc, ctrl } = setup();
    const body = { name: 'X' } as never;
    await ctrl.updateProject('p', user, body);
    expect(svc.updateProject).toHaveBeenCalledWith('p', 'u1', body);
  });

  it('member and invite operations map email', async () => {
    const { svc, ctrl } = setup();
    const body = { email: 'a@b.c' } as never;
    await ctrl.addMemberByEmail('p', user, body);
    expect(svc.addMemberByEmail).toHaveBeenCalledWith('p', 'u1', 'a@b.c');
    await ctrl.acceptInvite('p', user, body);
    expect(svc.acceptInvite).toHaveBeenCalledWith('p', 'u1', 'a@b.c');
    await ctrl.declineInvite('p', user, body);
    expect(svc.declineInvite).toHaveBeenCalledWith('p', 'u1', 'a@b.c');
  });

  it('removeMember reorders args', async () => {
    const { svc, ctrl } = setup();
    await ctrl.removeMember('p', 'm1', user);
    expect(svc.removeMember).toHaveBeenCalledWith('p', 'm1', 'u1');
  });

  it('getProjectMembers defaults pagination', async () => {
    const { svc, ctrl } = setup();
    await ctrl.getProjectMembers('p', user, {} as never);
    expect(svc.getProjectMembers).toHaveBeenCalledWith('p', 'u1', 1, 20);
    await ctrl.getProjectMembers('p', user, { page: 4, limit: 2 } as never);
    expect(svc.getProjectMembers).toHaveBeenLastCalledWith('p', 'u1', 4, 2);
  });
});
