import { RealtimeService } from './realtime.service';

describe('RealtimeService', () => {
  it('does nothing before a server is set', () => {
    const svc = new RealtimeService();
    expect(() => svc.emitToUser('u1', 'e', {})).not.toThrow();
    expect(() => svc.emitToProject('p1', 'e', {})).not.toThrow();
  });

  it('emits to user and project rooms', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const svc = new RealtimeService();
    svc.setServer({ to } as never);
    svc.emitToUser('u1', 'ev', { a: 1 });
    expect(to).toHaveBeenLastCalledWith('user:u1');
    expect(emit).toHaveBeenLastCalledWith('ev', { a: 1 });
    svc.emitToProject('p1', 'ev2', 'x');
    expect(to).toHaveBeenLastCalledWith('project:p1');
    expect(emit).toHaveBeenLastCalledWith('ev2', 'x');
  });
});
