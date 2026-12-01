import { MeetingModule } from './meeting.module';
import { MeetingController } from './meeting.controller';
import { MeetingService } from './meeting.service';
import { MEETING_REPOSITORY } from './types/meeting.token';
import { PrismaMeetingRepository } from '../prisma/repositories/prisma-meeting.repository';
import { ProjectModule } from '../project/project.module';
import { CloudinaryModule } from '../infrastracture/cloudinary/cloudinary.module';

const meta = (k: string) => (Reflect.getMetadata(k, MeetingModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('MeetingModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([MeetingController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([MeetingService]));
  });
  it('maps MEETING_REPOSITORY to PrismaMeetingRepository'  , () => {
    expect(find(MEETING_REPOSITORY)).toEqual({ provide: MEETING_REPOSITORY, useClass: PrismaMeetingRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual([]);
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([ProjectModule, CloudinaryModule]));
  });
});
