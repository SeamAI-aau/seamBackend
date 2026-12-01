import { DeveloperActivityModule } from './developer-activity.module';
import { DeveloperActivityController } from './developer-activity.controller';
import { DeveloperActivityService } from './developer-activity.service';
import { DeveloperActivitySyncService } from './developer-activity-sync.service';
import { DEVELOPER_ACTIVITY_REPOSITORY } from './developer-activity.tokens';
import { PrismaDeveloperActivityRepository } from './prisma-developer-activity.repository';
import { PrismaModule } from '../prisma/prisma.module';
import { ProjectModule } from '../project/project.module';

const meta = (k: string) => (Reflect.getMetadata(k, DeveloperActivityModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('DeveloperActivityModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([DeveloperActivityController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([DeveloperActivityService, DeveloperActivitySyncService]));
  });
  it('maps DEVELOPER_ACTIVITY_REPOSITORY to PrismaDeveloperActivityRepository'  , () => {
    expect(find(DEVELOPER_ACTIVITY_REPOSITORY)).toEqual({ provide: DEVELOPER_ACTIVITY_REPOSITORY, useClass: PrismaDeveloperActivityRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([DeveloperActivityService]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([PrismaModule, ProjectModule]));
  });
});
