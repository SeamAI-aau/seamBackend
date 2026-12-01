import { JiraSyncQueue } from './jira-sync.queue';
import { NoopJiraSyncQueue } from './noop-jira-sync.queue';
import { JiraSyncProcessor } from './jira.sync.processor';

describe('JiraSyncQueue', () => {
  it('enqueues with idempotent job id and returns job id', async () => {
    const queue = { add: jest.fn().mockResolvedValue({ id: 'j1' }) };
    const q = new JiraSyncQueue(queue as never);
    expect(await q.enqueue('t1')).toBe('j1');
    expect(queue.add).toHaveBeenCalledWith(
      'create-ticket',
      { taskId: 't1' },
      expect.objectContaining({ jobId: 'jira-sync-t1', attempts: 5 }),
    );
  });

  it('falls back to deterministic id when job has none', async () => {
    const q = new JiraSyncQueue({ add: jest.fn().mockResolvedValue({}) } as never);
    expect(await q.enqueue('t2')).toBe('jira-sync-t2');
  });
});

describe('NoopJiraSyncQueue', () => {
  it('drops the job and returns noop', async () => {
    expect(await new NoopJiraSyncQueue().enqueue('t')).toBe('noop');
  });
});

describe('JiraSyncProcessor', () => {
  const job = (opts: Record<string, unknown> = {}) => ({ id: 'j', data: { taskId: 't1' }, attemptsMade: 1, opts }) as never;

  it('delegates to the sync service', async () => {
    const sync = { syncTaskToJira: jest.fn().mockResolvedValue(undefined) };
    await new JiraSyncProcessor(sync as never).process(job({ attempts: 3 }));
    expect(sync.syncTaskToJira).toHaveBeenCalledWith('t1');
  });

  it('rethrows errors (Error and non-Error) and defaults attempts', async () => {
    const sync = { syncTaskToJira: jest.fn().mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce('str') };
    const p = new JiraSyncProcessor(sync as never);
    await expect(p.process(job())).rejects.toThrow('x');
    await expect(p.process(job())).rejects.toBe('str');
  });
});
