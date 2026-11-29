import { assertProjectTaskAssignee } from './project-membership.util';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { IProjectRepository } from './types/project.repository';

const repoWith = (allowed: boolean) =>
  ({ canAssignTasksToUser: jest.fn().mockResolvedValue(allowed) }) as unknown as IProjectRepository;

describe('assertProjectTaskAssignee', () => {
  it('resolves when the user can be assigned', async () => {
    const repo = repoWith(true);
    await expect(assertProjectTaskAssignee(repo, 'p1', 'u1')).resolves.toBeUndefined();
    expect(repo.canAssignTasksToUser).toHaveBeenCalledWith('p1', 'u1');
  });

  it('throws a 403 FORBIDDEN AppException otherwise', async () => {
    const err = await assertProjectTaskAssignee(repoWith(false), 'p1', 'u1').catch((e) => e);
    expect(err).toBeInstanceOf(AppException);
    expect(err.errorCode).toBe(ErrorCode.FORBIDDEN);
    expect(err.getStatus()).toBe(403);
  });
});
