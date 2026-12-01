import { TaskModule } from './task.module';
import { TaskController } from './task.controller';
import { TaskService } from './task.service';
import { TASK_REPOSITORY } from './types/task.tokens';
import { PrismaTaskRepository } from '../prisma/repositories/prisma-tasks-repository';
import { ProjectModule } from '../project/project.module';
import { RealtimeModule } from '../infrastracture/realtime/realtime.module';

const meta = (k: string) => (Reflect.getMetadata(k, TaskModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('TaskModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([TaskController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([TaskService]));
  });
  it('maps TASK_REPOSITORY to PrismaTaskRepository'  , () => {
    expect(find(TASK_REPOSITORY)).toEqual({ provide: TASK_REPOSITORY, useClass: PrismaTaskRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([TASK_REPOSITORY]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([ProjectModule, RealtimeModule]));
  });
});
