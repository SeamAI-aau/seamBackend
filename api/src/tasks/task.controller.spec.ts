import { TaskController } from './task.controller';

describe('TaskController', () => {
  const setup = () => {
    const svc = {
      createTask: jest.fn().mockReturnValue('created'),
      getMyTasksGrouped: jest.fn().mockReturnValue('grouped'),
      getTasks: jest.fn().mockReturnValue('list'),
      updateTaskOutcome: jest.fn().mockReturnValue('outcome'),
      reassignTask: jest.fn().mockReturnValue('reassigned'),
      retryJiraSync: jest.fn().mockReturnValue('retry'),
      getProposedJiraTransitionsForTask: jest.fn().mockReturnValue('proposed'),
      getJiraTransitionsForTask: jest.fn().mockReturnValue('transitions'),
      getJiraIssueDetailsForTask: jest.fn().mockReturnValue('issue'),
      getJiraOverviewForTask: jest.fn().mockReturnValue('overview'),
      updateJiraIssueForTask: jest.fn().mockReturnValue('updated'),
      importJiraIssuesToTasks: jest.fn().mockReturnValue('imported'),
      transitionJiraIssueForTask: jest.fn().mockReturnValue('transitioned'),
      deleteTask: jest.fn().mockReturnValue('deleted'),
      getById: jest.fn().mockReturnValue('task'),
    };
    return { ctrl: new TaskController(svc as never), svc };
  };
  const user = { userId: 'u1' } as never;

  it('create passes user and body', () => {
    const s = setup();
    const body = { title: 't' } as never;
    expect(s.ctrl.create(body, user)).toBe('created');
    expect(s.svc.createTask).toHaveBeenCalledWith(user, body);
  });

  it('getMyTasksGrouped uses userId', () => {
    const s = setup();
    expect(s.ctrl.getMyTasksGrouped(user)).toBe('grouped');
    expect(s.svc.getMyTasksGrouped).toHaveBeenCalledWith('u1');
  });

  describe('list', () => {
    it('resolves assigneeId=me and applies defaults', () => {
      const s = setup();
      expect(s.ctrl.list({ assigneeId: 'me', projectId: 'p' } as never, user)).toBe('list');
      expect(s.svc.getTasks).toHaveBeenCalledWith('u1', {
        projectId: 'p',
        meetingId: undefined,
        assigneeId: 'u1',
        status: undefined,
        page: 1,
        limit: 20,
      });
    });
    it('passes explicit values through', () => {
      const s = setup();
      s.ctrl.list(
        { assigneeId: 'u2', meetingId: 'm', status: 'APPROVED', page: 3, limit: 5 } as never,
        user,
      );
      expect(s.svc.getTasks).toHaveBeenCalledWith('u1', {
        projectId: undefined,
        meetingId: 'm',
        assigneeId: 'u2',
        status: 'APPROVED',
        page: 3,
        limit: 5,
      });
    });
  });

  it('updateOutcome', () => {
    const s = setup();
    const body = { status: 'APPROVED' } as never;
    expect(s.ctrl.updateOutcome('t1', user, body)).toBe('outcome');
    expect(s.svc.updateTaskOutcome).toHaveBeenCalledWith('t1', 'u1', body);
  });

  it('reassign maps assigneeId, null when absent', () => {
    const s = setup();
    s.ctrl.reassign('t1', user, { assigneeId: 'u2' } as never);
    expect(s.svc.reassignTask).toHaveBeenLastCalledWith('t1', user, 'u2');
    s.ctrl.reassign('t1', user, {} as never);
    expect(s.svc.reassignTask).toHaveBeenLastCalledWith('t1', user, null);
    s.ctrl.reassign('t1', user, { assigneeId: null } as never);
    expect(s.svc.reassignTask).toHaveBeenLastCalledWith('t1', user, null);
  });

  it('retryJiraSync passes full user', () => {
    const s = setup();
    expect(s.ctrl.retryJiraSync('t1', user)).toBe('retry');
    expect(s.svc.retryJiraSync).toHaveBeenCalledWith('t1', user);
  });

  it('jira read endpoints use userId', () => {
    const s = setup();
    expect(s.ctrl.getProposedJiraTransitions('t1', user)).toBe('proposed');
    expect(s.svc.getProposedJiraTransitionsForTask).toHaveBeenCalledWith('t1', 'u1');
    expect(s.ctrl.getJiraTransitions('t1', user)).toBe('transitions');
    expect(s.svc.getJiraTransitionsForTask).toHaveBeenCalledWith('t1', 'u1');
    expect(s.ctrl.getJiraIssue('t1', user)).toBe('issue');
    expect(s.svc.getJiraIssueDetailsForTask).toHaveBeenCalledWith('t1', 'u1');
    expect(s.ctrl.getJiraOverview('t1', user)).toBe('overview');
    expect(s.svc.getJiraOverviewForTask).toHaveBeenCalledWith('t1', 'u1');
  });

  it('updateJiraIssue maps only allowed fields', () => {
    const s = setup();
    const r = s.ctrl.updateJiraIssue('t1', user, {
      summary: 's',
      priorityName: 'High',
      assigneeAccountId: 'acc',
      extra: 'x',
    } as never);
    expect(r).toBe('updated');
    expect(s.svc.updateJiraIssueForTask).toHaveBeenCalledWith('t1', 'u1', {
      summary: 's',
      priorityName: 'High',
      assigneeAccountId: 'acc',
    });
  });

  it('importJiraTasks', () => {
    const s = setup();
    expect(s.ctrl.importJiraTasks('p1', user)).toBe('imported');
    expect(s.svc.importJiraIssuesToTasks).toHaveBeenCalledWith('p1', user);
  });

  it('transitionJiraIssue', () => {
    const s = setup();
    expect(s.ctrl.transitionJiraIssue('t1', user, { transitionId: '21' } as never)).toBe('transitioned');
    expect(s.svc.transitionJiraIssueForTask).toHaveBeenCalledWith('t1', 'u1', '21');
  });

  it('deleteTask and getById', () => {
    const s = setup();
    expect(s.ctrl.deleteTask('t1', user)).toBe('deleted');
    expect(s.svc.deleteTask).toHaveBeenCalledWith('t1', user);
    expect(s.ctrl.getById('t1', user)).toBe('task');
    expect(s.svc.getById).toHaveBeenCalledWith('t1', 'u1');
  });
});
