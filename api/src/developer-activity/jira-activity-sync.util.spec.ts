import { jiraActivityTypeForChangelogField, toJiraJqlDate } from './jira-activity-sync.util';

describe('jiraActivityTypeForChangelogField', () => {
  it('maps status and assignee case-insensitively', () => {
    expect(jiraActivityTypeForChangelogField('status')).toBe('jira_status_change');
    expect(jiraActivityTypeForChangelogField('Status')).toBe('jira_status_change');
    expect(jiraActivityTypeForChangelogField('ASSIGNEE')).toBe('jira_assignee_change');
  });

  it('returns null for unsupported fields', () => {
    expect(jiraActivityTypeForChangelogField('priority')).toBeNull();
    expect(jiraActivityTypeForChangelogField('')).toBeNull();
  });
});

describe('toJiraJqlDate', () => {
  it('formats an ISO timestamp as yyyy-MM-dd', () => {
    expect(toJiraJqlDate('2026-05-28T08:16:00.000Z')).toBe('2026-05-28');
  });

  it('throws on invalid dates', () => {
    expect(() => toJiraJqlDate('not-a-date')).toThrow(RangeError);
  });
});
