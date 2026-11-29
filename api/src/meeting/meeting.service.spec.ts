import { MeetingService } from './meeting.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('MeetingService', () => {
  const flush = () => new Promise((r) => setImmediate(r));

  const setup = () => {
    const meetingRepo = {
      create: jest.fn().mockResolvedValue({ id: 'm1', audioUrl: 'http://a', title: 'T' }),
      findByProjectWithTaskCount: jest.fn().mockResolvedValue([{ id: 'm1' }]),
      countByProject: jest.fn().mockResolvedValue(45),
      findByIdWithTranscriptsAndTasks: jest.fn(),
      findById: jest.fn(),
    };
    const projectRepo = {
      findById: jest.fn().mockResolvedValue({ id: 'p1', ownerId: 'owner' }),
      isOwner: jest.fn().mockResolvedValue(false),
      isMember: jest.fn().mockResolvedValue(true),
    };
    const cloudinary = {
      uploadMeetingAudio: jest.fn().mockResolvedValue({ url: 'http://a', publicId: 'pub' }),
      deleteByPublicId: jest.fn().mockResolvedValue(undefined),
    };
    const dispatch = {
      isAiEngineEnabled: jest.fn().mockReturnValue(true),
      dispatchMeetingAudio: jest.fn().mockResolvedValue(undefined),
    };
    const logger = { log: jest.fn(), warn: jest.fn() };
    const activityLog = { log: jest.fn().mockResolvedValue(undefined) };
    const notification = { notify: jest.fn().mockResolvedValue(undefined) };
    const { prisma, service } = createMockPrisma();
    const svc = new MeetingService(
      meetingRepo as never,
      projectRepo as never,
      cloudinary as never,
      dispatch as never,
      logger as never,
      activityLog as never,
      notification as never,
      service,
    );
    return { svc, meetingRepo, projectRepo, cloudinary, dispatch, logger, activityLog, notification, prisma };
  };
  const file = {} as Express.Multer.File;

  describe('uploadMeeting', () => {
    it('uploads, creates, dispatches, logs and notifies', async () => {
      const s = setup();
      await expect(s.svc.uploadMeeting('p1', 'owner', file)).resolves.toEqual({ id: 'm1' });
      expect(s.cloudinary.uploadMeetingAudio).toHaveBeenCalledWith(file, { folderPrefix: 'p1' });
      expect(s.meetingRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ audioUrl: 'http://a', audioPublicId: 'pub', projectId: 'p1', createdById: 'owner' }),
      );
      expect(s.dispatch.dispatchMeetingAudio).toHaveBeenCalledWith({
        meetingId: 'm1',
        projectId: 'p1',
        audioUrl: 'http://a',
      });
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'meeting.uploaded' }));
      expect(s.notification.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'meeting_uploaded' }));
    });

    it('404s for missing project and 403s for non-owners before uploading', async () => {
      const s = setup();
      s.projectRepo.findById.mockResolvedValueOnce(null);
      await expect(s.svc.uploadMeeting('p1', 'owner', file)).rejects.toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
      await expect(s.svc.uploadMeeting('p1', 'someone', file)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      expect(s.cloudinary.uploadMeetingAudio).not.toHaveBeenCalled();
    });

    it('fails with 400 when the AI engine is not configured, without dispatching', async () => {
      const s = setup();
      s.dispatch.isAiEngineEnabled.mockReturnValue(false);
      await expect(s.svc.uploadMeeting('p1', 'owner', file)).rejects.toMatchObject({
        errorCode: 'VALIDATION_ERROR',
      });
      expect(s.dispatch.dispatchMeetingAudio).not.toHaveBeenCalled();
    });

    it('ignores activity-log and notification failures', async () => {
      const s = setup();
      s.activityLog.log.mockRejectedValue(new Error('x'));
      s.notification.notify.mockRejectedValue(new Error('y'));
      await expect(s.svc.uploadMeeting('p1', 'owner', file)).resolves.toEqual({ id: 'm1' });
      await flush();
    });
  });

  describe('listByProject', () => {
    it('paginates for project members', async () => {
      const s = setup();
      const res = await s.svc.listByProject('p1', 'u', 3, 20);
      expect(s.meetingRepo.findByProjectWithTaskCount).toHaveBeenCalledWith('p1', { skip: 40, take: 20 });
      expect(res).toEqual({ items: [{ id: 'm1' }], total: 45, page: 3, limit: 20, totalPages: 3 });
    });

    it('denies users who are neither owner nor member', async () => {
      const s = setup();
      s.projectRepo.isMember.mockResolvedValue(false);
      await expect(s.svc.listByProject('p1', 'u')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
    });
  });

  describe('getByIdWithDetails', () => {
    it('returns the meeting when it belongs to the project', async () => {
      const s = setup();
      s.meetingRepo.findByIdWithTranscriptsAndTasks.mockResolvedValue({ id: 'm1', projectId: 'p1' });
      await expect(s.svc.getByIdWithDetails('p1', 'm1', 'u')).resolves.toEqual({ id: 'm1', projectId: 'p1' });
    });

    it('404s when missing or from another project', async () => {
      const s = setup();
      s.meetingRepo.findByIdWithTranscriptsAndTasks.mockResolvedValueOnce(null);
      await expect(s.svc.getByIdWithDetails('p1', 'm1', 'u')).rejects.toMatchObject({ errorCode: 'MEETING_NOT_FOUND' });
      s.meetingRepo.findByIdWithTranscriptsAndTasks.mockResolvedValueOnce({ id: 'm1', projectId: 'other' });
      await expect(s.svc.getByIdWithDetails('p1', 'm1', 'u')).rejects.toMatchObject({ errorCode: 'MEETING_NOT_FOUND' });
    });
  });

  describe('deleteMeeting', () => {
    const meeting = { id: 'm1', projectId: 'p1', createdById: 'uploader', title: 'T', audioPublicId: 'pub' };

    it('404s when meeting is missing or in another project', async () => {
      const s = setup();
      s.meetingRepo.findById.mockResolvedValueOnce(null);
      await expect(s.svc.deleteMeeting('p1', 'm1', 'u')).rejects.toMatchObject({ errorCode: 'MEETING_NOT_FOUND' });
      s.meetingRepo.findById.mockResolvedValueOnce({ ...meeting, projectId: 'other' });
      await expect(s.svc.deleteMeeting('p1', 'm1', 'u')).rejects.toMatchObject({ errorCode: 'MEETING_NOT_FOUND' });
    });

    it('403s for members who are neither owner nor uploader', async () => {
      const s = setup();
      s.meetingRepo.findById.mockResolvedValue(meeting);
      await expect(s.svc.deleteMeeting('p1', 'm1', 'random')).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
      expect(s.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lets the uploader delete: removes audio then rows in one transaction', async () => {
      const s = setup();
      s.meetingRepo.findById.mockResolvedValue(meeting);
      const tx = {
        task: { deleteMany: jest.fn() },
        transcript: { deleteMany: jest.fn() },
        transcriptBlocker: { deleteMany: jest.fn() },
        meeting: { delete: jest.fn() },
      };
      s.prisma.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
      await expect(s.svc.deleteMeeting('p1', 'm1', 'uploader')).resolves.toEqual({ id: 'm1', deleted: true });
      expect(s.cloudinary.deleteByPublicId).toHaveBeenCalledWith('pub');
      expect(tx.task.deleteMany).toHaveBeenCalledWith({ where: { meetingId: 'm1' } });
      expect(tx.transcript.deleteMany).toHaveBeenCalled();
      expect(tx.transcriptBlocker.deleteMany).toHaveBeenCalled();
      expect(tx.meeting.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
      expect(s.activityLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'meeting.deleted' }));
    });

    it('still deletes rows when Cloudinary fails, and skips it for blank public ids', async () => {
      const s = setup();
      s.projectRepo.isOwner.mockResolvedValue(true);
      s.prisma.$transaction.mockResolvedValue(undefined);
      s.meetingRepo.findById.mockResolvedValueOnce(meeting);
      s.cloudinary.deleteByPublicId.mockRejectedValue(new Error('cdn'));
      await expect(s.svc.deleteMeeting('p1', 'm1', 'owner')).resolves.toMatchObject({ deleted: true });
      expect(s.logger.warn).toHaveBeenCalled();

      s.cloudinary.deleteByPublicId.mockClear();
      s.meetingRepo.findById.mockResolvedValueOnce({ ...meeting, audioPublicId: '  ' });
      await s.svc.deleteMeeting('p1', 'm1', 'owner');
      expect(s.cloudinary.deleteByPublicId).not.toHaveBeenCalled();
    });
  });
});
