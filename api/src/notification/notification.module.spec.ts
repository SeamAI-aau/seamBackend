import { NotificationModule } from './notification.module';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { NOTIFICATION_REPOSITORY } from './notification.tokens';
import { PrismaNotificationRepository } from './prisma-notification.repository';
import { PrismaModule } from '../prisma/prisma.module';
import { MailModule } from '../infrastracture/mail/mail.module';
import { RealtimeModule } from '../infrastracture/realtime/realtime.module';

const meta = (k: string) => (Reflect.getMetadata(k, NotificationModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('NotificationModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([NotificationController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([NotificationService]));
  });
  it('maps NOTIFICATION_REPOSITORY to PrismaNotificationRepository'  , () => {
    expect(find(NOTIFICATION_REPOSITORY)).toEqual({ provide: NOTIFICATION_REPOSITORY, useClass: PrismaNotificationRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([NotificationService]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([PrismaModule, MailModule, RealtimeModule]));
  });
});
