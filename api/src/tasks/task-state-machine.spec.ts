import { TaskStateMachine } from './task-state-machine';

describe('TaskStateMachine', () => {
  const allowed: [string, string][] = [
    ['EXTRACTED', 'SENT_TO_DEVELOPER'],
    ['SENT_TO_DEVELOPER', 'APPROVED'],
    ['SENT_TO_DEVELOPER', 'REJECTED'],
    ['SENT_TO_DEVELOPER', 'EXTRACTED'],
    ['SENT_TO_DEVELOPER', 'SENT_TO_DEVELOPER'], // direct reassign
    ['APPROVED', 'SYNCED'],
  ];
  it.each(allowed)('allows %s -> %s', (from, to) => {
    expect(TaskStateMachine.canTransition(from as never, to as never)).toBe(true);
  });

  const denied: [string, string][] = [
    ['EXTRACTED', 'APPROVED'],
    ['EXTRACTED', 'REJECTED'],
    ['EXTRACTED', 'SYNCED'],
    ['APPROVED', 'REJECTED'],
    ['APPROVED', 'EXTRACTED'],
    ['REJECTED', 'APPROVED'],
    ['REJECTED', 'EXTRACTED'],
    ['SYNCED', 'APPROVED'],
    ['SYNCED', 'EXTRACTED'],
    ['EXTRACTED', 'EXTRACTED'],
    ['APPROVED', 'SENT_TO_DEVELOPER'],
    ['REJECTED', 'SENT_TO_DEVELOPER'],
    ['SYNCED', 'SENT_TO_DEVELOPER'],
    ['SYNCED', 'SYNCED'],
  ];
  it.each(denied)('rejects %s -> %s', (from, to) => {
    expect(TaskStateMachine.canTransition(from as never, to as never)).toBe(false);
  });

  it('returns false for an unknown source status', () => {
    expect(TaskStateMachine.canTransition('BOGUS' as never, 'APPROVED' as never)).toBe(false);
  });
});
