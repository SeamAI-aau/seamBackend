jest.mock('./config/config.module', () => ({ ConfigModule: class ConfigModule {} }));
import { APP_FILTER } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppController } from './app.controller';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { ConfigModule } from './config/config.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { ProjectModule } from './project/project.module';
import { MeetingModule } from './meeting/meeting.module';
import { TaskModule } from './tasks/task.module';
import { JiraModule } from './integrations/jira/jira.module';
import { GithubModule } from './integrations/github/github.module';
import { RealtimeModule } from './infrastracture/realtime/realtime.module';

describe('AppModule', () => {
  const imports = Reflect.getMetadata('imports', AppModule) as any[];

  it('imports all feature modules', () => {
    expect(imports).toEqual(
      expect.arrayContaining([
        ConfigModule,
        PrismaModule,
        AuthModule,
        UserModule,
        ProjectModule,
        MeetingModule,
        TaskModule,
        JiraModule,
        GithubModule,
        RealtimeModule,
      ]),
    );
  });

  it('configures the pino LoggerModule', () => {
    expect(imports.some((i) => i?.module?.name === 'LoggerModule')).toBe(true);
  });

  it('registers the global exception filter and AppController', () => {
    expect(Reflect.getMetadata('providers', AppModule)).toContainEqual({
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    });
    expect(Reflect.getMetadata('controllers', AppModule)).toEqual([AppController]);
  });
});
