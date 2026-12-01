import { JiraProposalAction } from '@prisma/client';
import { deriveJiraProposal } from './derive-jira-proposal.util';

const CREATE = {
  jiraProposalAction: JiraProposalAction.CREATE,
  jiraProposalIssueKey: null,
  jiraProposalTransitionId: null,
  jiraProposalTargetStatus: null,
};

describe('deriveJiraProposal', () => {
  it('defaults to CREATE for an empty task', () => {
    expect(deriveJiraProposal({} as never)).toEqual(CREATE);
  });

  it('explicit transition with valid key (uppercased, from task_id) yields TRANSITION', () => {
    expect(
      deriveJiraProposal({
        jiraAction: ' Transition ',
        task_id: 'abc-12',
        suggested_status: 'Done',
        jiraProposalTransitionId: ' 31 ',
      } as never),
    ).toEqual({
      jiraProposalAction: JiraProposalAction.TRANSITION,
      jiraProposalIssueKey: 'ABC-12',
      jiraProposalTransitionId: '31',
      jiraProposalTargetStatus: 'Done',
    });
  });

  it('explicit transition without target status/transition id nulls them', () => {
    expect(deriveJiraProposal({ jiraAction: 'transition', jiraIssueKey: 'AB-1' } as never)).toEqual({
      jiraProposalAction: JiraProposalAction.TRANSITION,
      jiraProposalIssueKey: 'AB-1',
      jiraProposalTransitionId: null,
      jiraProposalTargetStatus: null,
    });
  });

  it('explicit transition with invalid key falls through to CREATE', () => {
    expect(deriveJiraProposal({ jiraAction: 'transition', jiraIssueKey: 'nope' } as never)).toEqual(CREATE);
    expect(deriveJiraProposal({ jiraAction: 'transition' } as never)).toEqual(CREATE);
  });

  it('explicit create ignores issue key', () => {
    expect(deriveJiraProposal({ jiraAction: 'CREATE', jiraIssueKey: 'AB-1', suggested_status: 'Done' } as never)).toEqual(CREATE);
  });

  it('implicit transition when target status differs from current', () => {
    expect(
      deriveJiraProposal({ jiraIssueKey: 'AB-1', jiraProposalTargetStatus: 'Done', current_status: 'To Do' } as never),
    ).toEqual({
      jiraProposalAction: JiraProposalAction.TRANSITION,
      jiraProposalIssueKey: 'AB-1',
      jiraProposalTransitionId: null,
      jiraProposalTargetStatus: 'Done',
    });
  });

  it('implicit transition when target status set and no current status', () => {
    expect(deriveJiraProposal({ jiraIssueKey: 'AB-1', suggested_status: 'Done' } as never).jiraProposalAction).toBe(
      JiraProposalAction.TRANSITION,
    );
  });

  it('transition id alone implies TRANSITION', () => {
    expect(deriveJiraProposal({ jiraIssueKey: 'AB-1', jiraProposalTransitionId: '5' } as never)).toEqual({
      jiraProposalAction: JiraProposalAction.TRANSITION,
      jiraProposalIssueKey: 'AB-1',
      jiraProposalTransitionId: '5',
      jiraProposalTargetStatus: null,
    });
  });

  it('same status (case-insensitive) with valid key falls to CREATE', () => {
    expect(
      deriveJiraProposal({ jiraIssueKey: 'AB-1', suggested_status: 'done', current_status: 'DONE' } as never),
    ).toEqual(CREATE);
  });

  it('valid key with no status info falls to CREATE', () => {
    expect(deriveJiraProposal({ jiraIssueKey: 'AB-1' } as never)).toEqual(CREATE);
  });
});
