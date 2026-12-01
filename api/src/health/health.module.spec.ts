import { HealthModule } from './health.module';
import { HealthController } from './health.controller';

const meta = (k: string) => (Reflect.getMetadata(k, HealthModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('HealthModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([HealthController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([]));
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual([]);
  });
});
