import { ActivityLogModule } from './activity-log.module';
import { ActivityLogController } from './activity-log.controller';
import { ActivityLogService } from './activity-log.service';
import { ACTIVITY_LOG_REPOSITORY } from './activity-log.tokens';
import { PrismaActivityLogRepository } from './prisma-activity-log.repository';

const meta = (k: string) => (Reflect.getMetadata(k, ActivityLogModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('ActivityLogModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([ActivityLogController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([ActivityLogService]));
  });
  it('maps ACTIVITY_LOG_REPOSITORY to PrismaActivityLogRepository'  , () => {
    expect(find(ACTIVITY_LOG_REPOSITORY)).toEqual({ provide: ACTIVITY_LOG_REPOSITORY, useClass: PrismaActivityLogRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([ActivityLogService]));
  });
});
