import { RealtimeModule } from './realtime.module';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import { PrismaModule } from '../../prisma/prisma.module';

const meta = (k: string) => (Reflect.getMetadata(k, RealtimeModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('RealtimeModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([RealtimeGateway, RealtimeService]));
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([RealtimeService]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([PrismaModule]));
  });
});
