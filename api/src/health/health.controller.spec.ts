import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns ok status with ISO timestamp', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-02T03:04:05.000Z'));
    expect(new HealthController().check()).toEqual({
      status: 'ok',
      timestamp: '2026-01-02T03:04:05.000Z',
    });
    jest.useRealTimers();
  });
});
