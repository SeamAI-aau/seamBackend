import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import * as https from 'https';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryService } from './cloudinary.service';
import { AppException } from '../../common/errors/app.exception';

jest.mock('cloudinary', () => ({
  v2: { config: jest.fn(), uploader: { upload_stream: jest.fn(), destroy: jest.fn() } },
}));
jest.mock('https', () => ({ get: jest.fn() }));
jest.mock('fs', () => ({ ...jest.requireActual('fs'), createReadStream: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs') as { createReadStream: jest.Mock };

const upload = cloudinary.uploader.upload_stream as unknown as jest.Mock;
const destroy = cloudinary.uploader.destroy as unknown as jest.Mock;
const httpsGet = https.get as unknown as jest.Mock;

describe('CloudinaryService', () => {
  const logger = { warn: jest.fn() };
  const make = () =>
    new CloudinaryService({ get: jest.fn((k: string) => `v-${k}`) } as never, logger as never);

  /** upload_stream mock: returns a PassThrough-like sink and calls cb with the given outcome on end. */
  const mockUpload = (outcome: { error?: unknown; result?: unknown }) => {
    const first = new PassThrough();
    jest.spyOn(first, 'destroy');
    let used = false;
    upload.mockImplementation((_opts: unknown, cb: (e: unknown, r: unknown) => void) => {
      const sink = used ? new PassThrough() : first;
      used = true;
      sink.on('finish', () => cb(outcome.error ?? null, outcome.result));
      sink.resume();
      return sink;
    });
    return first;
  };
  const rejection = async (p: Promise<unknown>) => (await p.catch((e) => e)) as AppException;

  beforeEach(() => jest.clearAllMocks());

  it('configures cloudinary from config', () => {
    make();
    expect(cloudinary.config).toHaveBeenCalledWith({
      cloud_name: 'v-CLOUDINARY_CLOUD_NAME',
      api_key: 'v-CLOUDINARY_API_KEY',
      api_secret: 'v-CLOUDINARY_API_SECRET',
    });
  });

  describe('uploads from buffer', () => {
    const file = { buffer: Buffer.from('x') } as never;
    it('uploadMeetingAudio with and without prefix', async () => {
      mockUpload({ result: { secure_url: 'https://s', url: 'http://u', public_id: 'pid' } });
      const svc = make();
      expect(await svc.uploadMeetingAudio(file)).toEqual({ url: 'https://s', publicId: 'pid' });
      expect(upload.mock.calls[0][0]).toEqual({ resource_type: 'video', folder: 'meeting-audio' });
      await svc.uploadMeetingAudio(file, { folderPrefix: ' proj1 ' });
      expect(upload.mock.calls[1][0].folder).toBe('meeting-audio/proj1');
      await svc.uploadMeetingAudio(file, { folderPrefix: '  ' });
      expect(upload.mock.calls[2][0].folder).toBe('meeting-audio');
    });
    it('uploadVoiceSample and uploadAvatar use per-user folders', async () => {
      mockUpload({ result: { url: 'http://u' } });
      const svc = make();
      expect(await svc.uploadVoiceSample(file, 'u1')).toEqual({ url: 'http://u', publicId: '' });
      expect(upload.mock.calls[0][0]).toEqual({ resource_type: 'video', folder: 'voice-samples/u1' });
      await svc.uploadAvatar(file, 'u1');
      expect(upload.mock.calls[1][0]).toEqual({ resource_type: 'image', folder: 'avatars/u1' });
    });
    it('maps missing url in result to 500', async () => {
      mockUpload({ result: { public_id: 'p' } });
      const err = await rejection(make().uploadAvatar(file, 'u1'));
      expect(err).toBeInstanceOf(AppException);
      expect(err.getStatus()).toBe(500);
    });
    it('error message reflects the resource being uploaded', async () => {
      mockUpload({ error: new Error('boom') });
      const svc = make();
      const msg = async (p: Promise<unknown>) => (await rejection(p)).message;
      expect(await msg(svc.uploadAvatar(file, 'u1'))).toBe('Failed to upload avatar to Cloudinary');
      expect(await msg(svc.uploadVoiceSample(file, 'u1'))).toBe('Failed to upload voice sample to Cloudinary');
      expect(await msg(svc.uploadMeetingAudio(file))).toBe('Failed to upload audio to Cloudinary');
    });
    it('maps upload error and empty result to 500', async () => {
      mockUpload({ error: new Error('boom') });
      const err = await rejection(make().uploadAvatar(file, 'u1'));
      expect(err.getStatus()).toBe(500);
      expect(logger.warn).toHaveBeenCalled();
      mockUpload({ result: undefined });
      expect((await rejection(make().uploadAvatar(file, 'u1'))).getStatus()).toBe(500);
    });
  });

  describe('uploads from path or stream', () => {
    it('streams from file path', async () => {
      const sink = mockUpload({ result: { secure_url: 's', public_id: 'p' } });
      const rs = new PassThrough();
      fs.createReadStream.mockReturnValue(rs);
      const promise = make().uploadAvatar({ path: '/tmp/x' } as never, 'u1');
      rs.end('data');
      expect(await promise).toEqual({ url: 's', publicId: 'p' });
      expect(sink.writableEnded).toBe(true);
    });
    it('rejects when read stream errors', async () => {
      const sink = mockUpload({ result: { secure_url: 's' } });
      const rs = new PassThrough();
      fs.createReadStream.mockReturnValue(rs);
      const promise = rejection(make().uploadAvatar({ path: '/tmp/x' } as never, 'u1'));
      rs.emit('error', new Error('read'));
      const err = await promise;
      expect(err.getStatus()).toBe(500);
      expect(sink.destroy).toHaveBeenCalled();
    });
    it('streams from file.stream and handles its error', async () => {
      mockUpload({ result: { secure_url: 's' } });
      const stream = new PassThrough();
      const p1 = make().uploadAvatar({ stream } as never, 'u1');
      stream.end('x');
      expect((await p1).url).toBe('s');

      const sink = mockUpload({ result: { secure_url: 's' } });
      const stream2 = new PassThrough();
      const p2 = rejection(make().uploadAvatar({ stream: stream2 } as never, 'u1'));
      stream2.emit('error', new Error('x'));
      expect((await p2).getStatus()).toBe(500);
      expect(sink.destroy).toHaveBeenCalled();
    });
    it('rejects 400 when no data source', async () => {
      const sink = mockUpload({ result: { secure_url: 's' } });
      const err = await rejection(make().uploadAvatar({} as never, 'u1'));
      expect(err.getStatus()).toBe(400);
      expect(sink.destroy).toHaveBeenCalled();
    });
  });

  describe('getVoiceSampleStream', () => {
    type Resp = { statusCode?: number; headers?: Record<string, string>; resume?: jest.Mock };
    type Req = EventEmitter & { setTimeout: jest.Mock; destroy: jest.Mock };
    let lastReq: Req;
    const mkReq = (): Req => {
      const req = new EventEmitter() as Req;
      req.setTimeout = jest.fn();
      req.destroy = jest.fn((err?: Error) => {
        if (err) req.emit('error', err);
      });
      lastReq = req;
      return req;
    };
    const mockGet = (response?: Resp, emitError?: Error) => {
      httpsGet.mockImplementation((_url: string, cb: (r: unknown) => void) => {
        const req = mkReq();
        process.nextTick(() => (emitError ? req.emit('error', emitError) : cb(response)));
        return req;
      });
    };
    it('resolves with the response on 200', async () => {
      const response = { statusCode: 200 };
      mockGet(response);
      expect(await make().getVoiceSampleStream('https://x')).toBe(response);
    });
    it.each([[404], [undefined]])('rejects 502 on status %s', async (statusCode) => {
      mockGet({ statusCode, resume: jest.fn() });
      const err = await rejection(make().getVoiceSampleStream('https://x'));
      expect(err.getStatus()).toBe(502);
    });
    it('rejects 502 on request error', async () => {
      mockGet(undefined, new Error('net'));
      const err = await rejection(make().getVoiceSampleStream('https://x'));
      expect(err.getStatus()).toBe(502);
    });
    it('sets a 15s request timeout that aborts the request with a 502', async () => {
      httpsGet.mockImplementation(() => mkReq());
      const p = rejection(make().getVoiceSampleStream('https://x'));
      expect(lastReq.setTimeout).toHaveBeenCalledWith(15_000, expect.any(Function));
      lastReq.setTimeout.mock.calls[0][1]();
      expect(lastReq.destroy).toHaveBeenCalled();
      expect((await p).getStatus()).toBe(502);
    });
    it('follows redirects (relative and absolute)', async () => {
      const final = { statusCode: 200 };
      const responses: Record<string, Resp> = {
        'https://a/x': { statusCode: 302, headers: { location: '/y' }, resume: jest.fn() },
        'https://a/y': { statusCode: 301, headers: { location: 'https://b/z' }, resume: jest.fn() },
        'https://b/z': final,
      };
      httpsGet.mockImplementation((url: string, cb: (r: unknown) => void) => {
        const req = mkReq();
        process.nextTick(() => cb(responses[url]));
        return req;
      });
      expect(await make().getVoiceSampleStream('https://a/x')).toBe(final);
      expect(httpsGet.mock.calls.map((c) => c[0])).toEqual(['https://a/x', 'https://a/y', 'https://b/z']);
    });
    it('gives up after 3 redirects', async () => {
      httpsGet.mockImplementation((_url: string, cb: (r: unknown) => void) => {
        const req = mkReq();
        process.nextTick(() =>
          cb({ statusCode: 302, headers: { location: 'https://loop/' }, resume: jest.fn() }),
        );
        return req;
      });
      const err = await rejection(make().getVoiceSampleStream('https://a/x'));
      expect(err.getStatus()).toBe(502);
      expect(httpsGet).toHaveBeenCalledTimes(4);
    });
    it('refuses redirects to non-https targets', async () => {
      mockGet({ statusCode: 302, headers: { location: 'http://evil/' }, resume: jest.fn() });
      expect((await rejection(make().getVoiceSampleStream('https://a/x'))).getStatus()).toBe(502);
      expect(httpsGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteByPublicId', () => {
    it('resolves on success with default and explicit resource type', async () => {
      destroy.mockImplementation((_id: string, _o: unknown, cb: (e?: unknown) => void) => cb());
      const svc = make();
      await expect(svc.deleteByPublicId('p')).resolves.toBeUndefined();
      expect(destroy.mock.calls[0][1]).toEqual({ resource_type: 'video' });
      await svc.deleteByPublicId('p', 'image');
      expect(destroy.mock.calls[1][1]).toEqual({ resource_type: 'image' });
    });
    it('maps errors to 500', async () => {
      destroy.mockImplementation((_id: string, _o: unknown, cb: (e?: unknown) => void) => cb(new Error('x')));
      const err = await rejection(make().deleteByPublicId('p'));
      expect(err.getStatus()).toBe(500);
      expect(logger.warn).toHaveBeenCalled();
    });
  });
});
