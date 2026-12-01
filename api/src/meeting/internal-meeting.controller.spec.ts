import { UnauthorizedException } from '@nestjs/common';
import { InternalMeetingController } from './internal-meeting.controller';

describe('InternalMeetingController', () => {
  const setup = (secret: string | null = 'shh') => {
    const config = { get: jest.fn((k: string) => (k === 'WORKER_SECRET' ? (secret ?? undefined) : undefined)) };
    const proc = { handleWorkerResult: jest.fn().mockResolvedValue(undefined) };
    const ctrl = new InternalMeetingController(config as never, proc as never);
    return { ctrl, proc };
  };

  it('rejects when WORKER_SECRET is not configured', async () => {
    const s = setup(null);
    await expect(s.ctrl.receiveResult('m', {} as never, 'shh')).rejects.toThrow('Worker callback not configured');
    expect(s.proc.handleWorkerResult).not.toHaveBeenCalled();
  });

  it.each([[undefined], [''], ['wrong'], ['shh-longer']])('rejects invalid secret %p', async (h) => {
    const s = setup();
    await expect(s.ctrl.receiveResult('m', {} as never, h)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(s.proc.handleWorkerResult).not.toHaveBeenCalled();
  });

  it('processes a full payload with a valid secret', async () => {
    const s = setup();
    const payload = {
      status: 'done',
      transcript: 'hello',
      tasks: [{ a: 1 }],
      new_tasks: [{}],
      transitioned_tasks: [{}],
      blockers: [{}],
      summary: 's',
    } as never;
    await expect(s.ctrl.receiveResult('m1', payload, 'shh')).resolves.toEqual({ message: 'Received' });
    expect(s.proc.handleWorkerResult).toHaveBeenCalledWith('m1', payload);
  });

  it('handles a sparse payload', async () => {
    const s = setup();
    const payload = { status: 'failed' } as never;
    await expect(s.ctrl.receiveResult('m1', payload, 'shh')).resolves.toEqual({ message: 'Received' });
    expect(s.proc.handleWorkerResult).toHaveBeenCalledWith('m1', payload);
  });
});
