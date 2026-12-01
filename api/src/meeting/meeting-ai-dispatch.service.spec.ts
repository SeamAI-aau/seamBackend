import { MeetingStatus } from '@prisma/client';
import { MeetingAiDispatchService } from './meeting-ai-dispatch.service';
import { createMockPrisma } from '../prisma/testing/mock-prisma';

describe('MeetingAiDispatchService', () => {
  const params = { meetingId: 'm1', projectId: 'p1', audioUrl: 'https://cdn/a.mp3' };
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  const setup = (config: Record<string, unknown> = { AI_ENGINE_BASE_URL: 'http://engine:8000/' }) => {
    const configService = { get: jest.fn((k: string) => config[k]) };
    const { prisma, service } = createMockPrisma();
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const svc = new MeetingAiDispatchService(configService as never, service, logger as never);
    return { svc, prisma, logger };
  };

  const res = (status: number, body: string) => ({ status, text: jest.fn().mockResolvedValue(body) });

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as never;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  describe('isAiEngineEnabled', () => {
    it('is true with a URL, false when missing or blank', () => {
      expect(setup().svc.isAiEngineEnabled()).toBe(true);
      expect(setup({}).svc.isAiEngineEnabled()).toBe(false);
      expect(setup({ AI_ENGINE_BASE_URL: '   ' }).svc.isAiEngineEnabled()).toBe(false);
    });
  });

  describe('dispatchMeetingAudio', () => {
    it('does nothing when engine disabled', async () => {
      const s = setup({});
      await s.svc.dispatchMeetingAudio(params);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(s.prisma.meeting.update).not.toHaveBeenCalled();
    });

    it('posts form data and marks PROCESSING on 202 with job_id', async () => {
      fetchMock.mockResolvedValue(res(202, JSON.stringify({ job_id: ' job1 ', meeting_id: 'm1' })));
      const s = setup();
      await s.svc.dispatchMeetingAudio(params);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://engine:8000/api/v1/meetings/process-audio');
      expect(init.method).toBe('POST');
      expect((init.body as FormData).get('meeting_id')).toBe('m1');
      expect((init.body as FormData).get('project_id')).toBe('p1');
      expect((init.body as FormData).get('audio_url')).toBe(params.audioUrl);
      expect(s.prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: 'm1' },
        data: expect.objectContaining({
          status: MeetingStatus.PROCESSING,
          processingEngine: 'ai-engine-2',
          externalJobId: 'job1',
          lastProcessingError: null,
        }),
      });
      expect(s.logger.warn).not.toHaveBeenCalled();
    });

    it('warns on mismatched meeting_id but still succeeds; honors custom timeout', async () => {
      fetchMock.mockResolvedValue(res(202, JSON.stringify({ job_id: 'j', meeting_id: 'other' })));
      const s = setup({ AI_ENGINE_BASE_URL: 'http://e', AI_ENGINE_REQUEST_TIMEOUT_MS: 1000 });
      await s.svc.dispatchMeetingAudio(params);
      expect(s.logger.warn).toHaveBeenCalled();
      expect(s.prisma.meeting.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: MeetingStatus.PROCESSING }) }),
      );
    });

    it('marks FAILED on non-202 status', async () => {
      fetchMock.mockResolvedValue(res(500, 'boom'));
      const s = setup();
      await s.svc.dispatchMeetingAudio(params);
      expect(s.prisma.meeting.update).toHaveBeenCalledWith({
        where: { id: 'm1' },
        data: { status: MeetingStatus.FAILED, lastProcessingError: 'AI engine expected HTTP 202, got 500: boom' },
      });
      expect(s.logger.error).toHaveBeenCalled();
    });

    it('marks FAILED when 202 body is not JSON', async () => {
      fetchMock.mockResolvedValue(res(202, 'not json'));
      const s = setup();
      await s.svc.dispatchMeetingAudio(params);
      const data = s.prisma.meeting.update.mock.calls[0][0].data;
      expect(data.status).toBe(MeetingStatus.FAILED);
      expect(data.lastProcessingError).toContain('not JSON with job_id');
    });

    it.each([['{}'], [JSON.stringify({ job_id: '  ' })], [JSON.stringify({ job_id: 5 })]])(
      'marks FAILED when job_id missing/invalid (%s)',
      async (body) => {
        fetchMock.mockResolvedValue(res(202, body));
        const s = setup();
        await s.svc.dispatchMeetingAudio(params);
        expect(s.prisma.meeting.update).toHaveBeenCalledWith({
          where: { id: 'm1' },
          data: { status: MeetingStatus.FAILED, lastProcessingError: 'AI engine 202 response missing job_id' },
        });
      },
    );

    it('marks FAILED on network error and stringifies non-Error rejections', async () => {
      fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const s = setup();
      await s.svc.dispatchMeetingAudio(params);
      expect(s.prisma.meeting.update.mock.calls[0][0].data.lastProcessingError).toBe('ECONNREFUSED');

      fetchMock.mockRejectedValueOnce('weird');
      await s.svc.dispatchMeetingAudio(params);
      expect(s.prisma.meeting.update.mock.calls[1][0].data.lastProcessingError).toBe('weird');
    });

    it('truncates long error messages to 8000 chars', async () => {
      fetchMock.mockRejectedValue(new Error('x'.repeat(9000)));
      const s = setup();
      await s.svc.dispatchMeetingAudio(params);
      expect(s.prisma.meeting.update.mock.calls[0][0].data.lastProcessingError).toHaveLength(8000);
    });
  });
});
