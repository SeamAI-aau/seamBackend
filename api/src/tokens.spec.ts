import { ACTIVITY_LOG_REPOSITORY } from './activity-log/activity-log.tokens';
import { AUTH_REPOSITORY, JWT_SERVICE } from './auth/auth.tokens';
import { DEVELOPER_ACTIVITY_REPOSITORY } from './developer-activity/developer-activity.tokens';
import { NOTIFICATION_REPOSITORY } from './notification/notification.tokens';
import { USER_REPOSITORY } from './user/user.token';
import { GITHUB_REPOSITORY } from './integrations/github/github.tokens';
import { JIRA_REPOSITORY } from './integrations/jira/jira.tokens';
import { MEETING_REPOSITORY, MEETING_SERVICE } from './meeting/types/meeting.token';
import { PROJECT_REPOSITORY, PROJECT_SERVICE } from './project/types/project.tokens';
import { TASK_REPOSITORY } from './tasks/types/task.tokens';

describe('DI tokens', () => {
  it('symbol tokens carry their names and are unique', () => {
    const syms = [
      ACTIVITY_LOG_REPOSITORY,
      AUTH_REPOSITORY,
      JWT_SERVICE,
      USER_REPOSITORY,
      MEETING_REPOSITORY,
      MEETING_SERVICE,
      PROJECT_REPOSITORY,
      PROJECT_SERVICE,
      TASK_REPOSITORY,
    ];
    syms.forEach((s) => expect(typeof s).toBe('symbol'));
    expect(new Set(syms).size).toBe(syms.length);
    expect(AUTH_REPOSITORY.description).toBe('AUTH_REPOSITORY');
    expect(TASK_REPOSITORY.description).toBe('TASK_REPOSITORY');
  });

  it('string tokens equal their names', () => {
    expect(DEVELOPER_ACTIVITY_REPOSITORY).toBe('DEVELOPER_ACTIVITY_REPOSITORY');
    expect(NOTIFICATION_REPOSITORY).toBe('NOTIFICATION_REPOSITORY');
    expect(GITHUB_REPOSITORY).toBe('GITHUB_REPOSITORY');
    expect(JIRA_REPOSITORY).toBe('JIRA_REPOSITORY');
  });
});
