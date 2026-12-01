import { ProjectModule } from './project.module';
import { ProjectController } from './project.controller';
import { ProjectService } from './project.service';
import { PROJECT_REPOSITORY } from './types/project.tokens';
import { PrismaProjectRepository } from '../prisma/repositories/prisma-project.repository';
import { ActivityLogModule } from '../activity-log/activity-log.module';
import { NotificationModule } from '../notification/notification.module';

const meta = (k: string) => (Reflect.getMetadata(k, ProjectModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('ProjectModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([ProjectController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([ProjectService]));
  });
  it('maps PROJECT_REPOSITORY to PrismaProjectRepository'  , () => {
    expect(find(PROJECT_REPOSITORY)).toEqual({ provide: PROJECT_REPOSITORY, useClass: PrismaProjectRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([PROJECT_REPOSITORY, ProjectService]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([ActivityLogModule, NotificationModule]));
  });
});
