import { getTaskProject, getTaskProjectId } from './task-project.util';

describe('task-project.util', () => {
  const task = { projectId: 'p1', project: { id: 'p1', ownerId: 'o1' } } as never;

  it('getTaskProjectId returns the task projectId', () => {
    expect(getTaskProjectId(task)).toBe('p1');
  });

  it('getTaskProject returns the included project', () => {
    expect(getTaskProject(task)).toEqual({ id: 'p1', ownerId: 'o1' });
  });
});
