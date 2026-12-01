import { SchedulingBootstrapService } from './scheduling-bootstrap.service';
import { DEFAULT_GITHUB_SYNC_REPEAT_MS } from './scheduling.constants';

describe('SchedulingBootstrapService', () => {
  const setup = (config: Record<string, string | undefined> = {}) => {
    const queue = { registerRepeatableSyncAll: jest.fn().mockResolvedValue(undefined) };
    const cfg = { get: jest.fn((k: string) => config[k]) };
    return { svc: new SchedulingBootstrapService(cfg as never, queue as never), queue };
  };

  it('skips registration when DISABLE_QUEUES=true', async () => {
    const s = setup({ DISABLE_QUEUES: 'true' });
    await s.svc.onModuleInit();
    expect(s.queue.registerRepeatableSyncAll).not.toHaveBeenCalled();
  });
  it('uses default interval when unset', async () => {
    const s = setup();
    await s.svc.onModuleInit();
    expect(s.queue.registerRepeatableSyncAll).toHaveBeenCalledWith(DEFAULT_GITHUB_SYNC_REPEAT_MS);
  });
  it('honours a valid override', async () => {
    const s = setup({ GITHUB_SYNC_REPEAT_MS: '120000', DISABLE_QUEUES: 'false' });
    await s.svc.onModuleInit();
    expect(s.queue.registerRepeatableSyncAll).toHaveBeenCalledWith(120000);
  });
  it.each(['59999', 'abc'])('falls back to default for invalid value %s', async (v) => {
    const s = setup({ GITHUB_SYNC_REPEAT_MS: v });
    await s.svc.onModuleInit();
    expect(s.queue.registerRepeatableSyncAll).toHaveBeenCalledWith(DEFAULT_GITHUB_SYNC_REPEAT_MS);
  });
});
