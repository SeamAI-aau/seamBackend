import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import {
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { GithubWebhookService } from './github-webhook.service';
import { createMockPrisma } from '../../prisma/testing/mock-prisma';

const SECRET = 'whsec';
const sign = (body: Buffer, secret = SECRET) =>
  `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
const bodyOf = (o: unknown) => Buffer.from(JSON.stringify(o));

describe('GithubWebhookService', () => {
  const setup = (config: Record<string, string | undefined> = { GITHUB_WEBHOOK_SECRET: SECRET }) => {
    const queue = { enqueueSyncProject: jest.fn().mockResolvedValue(undefined) };
    const projectRepo = {
      findProjectIdsByGithubRepoFullName: jest.fn().mockResolvedValue(['p1', 'p2']),
    };
    const syncService = { syncPullRequests: jest.fn().mockResolvedValue({ synced: 1 }) };
    const configService = { get: jest.fn((k: string) => config[k]) };
    const { prisma } = createMockPrisma();
    prisma.githubWebhookDelivery.findUnique.mockResolvedValue(null);
    prisma.githubWebhookDelivery.create.mockResolvedValue({});
    const svc = new GithubWebhookService(
      configService as never,
      prisma as never,
      queue as never,
      projectRepo as never,
      syncService as never,
    );
    return { svc, queue, projectRepo, prisma, syncService };
  };

  const prPayload = (action = 'opened', fullName: string | null = 'acme/app') => ({
    action,
    repository: fullName === null ? {} : { full_name: fullName },
  });

  const call = (
    s: ReturnType<typeof setup>,
    payload: unknown,
    over: Partial<{ event: string | undefined; deliveryId: string | undefined; sig: string }> = {},
  ) => {
    const rawBody = Buffer.isBuffer(payload) ? payload : bodyOf(payload);
    return s.svc.handleWebhook({
      rawBody,
      signature256: over.sig ?? sign(rawBody),
      deliveryId: 'deliveryId' in over ? over.deliveryId : 'd1',
      event: 'event' in over ? over.event : 'pull_request',
    });
  };

  describe('getWebhookSetup', () => {
    it('uses API_URL (trailing slashes trimmed) and reports secret configured', () => {
      const s = setup({ GITHUB_WEBHOOK_SECRET: SECRET, API_URL: 'https://api.x.com//' });
      const r = s.svc.getWebhookSetup();
      expect(r.payloadUrl).toBe('https://api.x.com/integrations/github/webhook');
      expect(r.secretConfigured).toBe(true);
      expect(r.events).toEqual(['pull_request']);
      expect(JSON.stringify(r)).not.toContain(SECRET);
    });

    it('falls back to localhost with PORT or 3000', () => {
      expect(setup({ PORT: '4000' }).svc.getWebhookSetup()).toMatchObject({
        payloadUrl: 'http://localhost:4000/integrations/github/webhook',
        secretConfigured: false,
      });
      expect(setup({}).svc.getWebhookSetup().payloadUrl).toBe(
        'http://localhost:3000/integrations/github/webhook',
      );
    });
  });

  describe('handleWebhook auth', () => {
    it('throws 503 when secret unset or blank', async () => {
      await expect(call(setup({}), prPayload())).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await expect(call(setup({ GITHUB_WEBHOOK_SECRET: '   ' }), prPayload())).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('rejects missing, malformed, wrong-secret and wrong-length signatures', async () => {
      const s = setup();
      const body = bodyOf(prPayload());
      const bad = [undefined, 'sha1=abc', 'abc', sign(body, 'other'), 'sha256=short'];
      for (const sig of bad) {
        await expect(
          s.svc.handleWebhook({ rawBody: body, signature256: sig, deliveryId: 'd', event: 'pull_request' }),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      }
      expect(s.prisma.githubWebhookDelivery.findUnique).not.toHaveBeenCalled();
    });

    it('rejects a signature computed over a tampered body', async () => {
      const s = setup();
      const sig = sign(bodyOf(prPayload('opened')));
      await expect(
        call(s, bodyOf(prPayload('closed')), { sig }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects missing or blank delivery id', async () => {
      const s = setup();
      await expect(call(s, prPayload(), { deliveryId: undefined })).rejects.toThrow(/X-GitHub-Delivery/);
      await expect(call(s, prPayload(), { deliveryId: '  ' })).rejects.toThrow(/X-GitHub-Delivery/);
    });
  });

  describe('handleWebhook routing', () => {
    it('returns duplicate for known delivery ids without side effects', async () => {
      const s = setup();
      s.prisma.githubWebhookDelivery.findUnique.mockResolvedValue({ deliveryId: 'd1' });
      expect(await call(s, prPayload())).toEqual({ ok: true, duplicate: true });
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
      expect(s.prisma.githubWebhookDelivery.create).not.toHaveBeenCalled();
    });

    it('trims delivery id', async () => {
      const s = setup();
      await call(s, prPayload(), { deliveryId: ' d9 ' });
      expect(s.prisma.githubWebhookDelivery.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { deliveryId: 'd9' } }),
      );
    });

    it.each([['ping'], ['PUSH'], [undefined]])('ignores event %p and records delivery', async (event) => {
      const s = setup();
      expect(await call(s, { zen: 'x' }, { event })).toEqual({ ok: true, ignored: true });
      expect(s.prisma.githubWebhookDelivery.create).toHaveBeenCalledWith({
        data: { deliveryId: 'd1' },
      });
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
    });

    it('accepts event name case-insensitively', async () => {
      const s = setup();
      const r = await call(s, prPayload(), { event: 'Pull_Request' });
      expect(r.queued).toBe(true);
    });

    it('rejects invalid JSON bodies (signed) with 400 and does not record the delivery', async () => {
      const s = setup();
      const p = call(s, Buffer.from('{not json'));
      await expect(p).rejects.toBeInstanceOf(BadRequestException);
      await expect(p).rejects.toThrow(/Invalid JSON/);
      expect(s.prisma.githubWebhookDelivery.create).not.toHaveBeenCalled();
    });

    it('ignores non-sync actions', async () => {
      const s = setup();
      expect(await call(s, prPayload('labeled'))).toEqual({ ok: true, ignored: true });
      expect(await call(s, { repository: { full_name: 'a/b' } })).toEqual({
        ok: true,
        ignored: true,
      });
      expect(s.prisma.githubWebhookDelivery.create).toHaveBeenCalledTimes(2);
    });

    it('ignores payloads without repo full_name', async () => {
      const s = setup();
      expect(await call(s, prPayload('opened', null))).toEqual({ ok: true, ignored: true });
      expect(await call(s, { action: 'opened' })).toEqual({ ok: true, ignored: true });
      expect(await call(s, prPayload('opened', '  '))).toEqual({ ok: true, ignored: true });
      expect(s.projectRepo.findProjectIdsByGithubRepoFullName).not.toHaveBeenCalled();
    });

    it('ignores repos with no linked projects', async () => {
      const s = setup();
      s.projectRepo.findProjectIdsByGithubRepoFullName.mockResolvedValue([]);
      expect(await call(s, prPayload())).toEqual({ ok: true, ignored: true });
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
    });

    it.each(['opened', 'synchronize', 'closed', 'reopened', 'edited', 'ready_for_review'])(
      'enqueues sync for each linked project on %s',
      async (action) => {
        const s = setup();
        const r = await call(s, prPayload(action, ' acme/app '));
        expect(s.projectRepo.findProjectIdsByGithubRepoFullName).toHaveBeenCalledWith('acme/app');
        expect(s.queue.enqueueSyncProject).toHaveBeenCalledTimes(2);
        expect(s.queue.enqueueSyncProject).toHaveBeenCalledWith('p1');
        expect(s.queue.enqueueSyncProject).toHaveBeenCalledWith('p2');
        expect(r).toEqual({ ok: true, queued: true, queuesDisabled: false, projectIds: 2 });
        expect(s.prisma.githubWebhookDelivery.create).toHaveBeenCalledWith({
          data: { deliveryId: 'd1' },
        });
      },
    );

    it('runs sync inline (no enqueue) when DISABLE_QUEUES=true', async () => {
      const s = setup({ GITHUB_WEBHOOK_SECRET: SECRET, DISABLE_QUEUES: 'true' });
      const r = await call(s, prPayload());
      expect(r).toEqual({ ok: true, queued: false, queuesDisabled: true, projectIds: 2 });
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
      expect(s.syncService.syncPullRequests).toHaveBeenCalledWith('p1');
      expect(s.syncService.syncPullRequests).toHaveBeenCalledWith('p2');
      expect(s.prisma.githubWebhookDelivery.create).toHaveBeenCalledTimes(1);
    });

    it('releases the delivery if the inline sync fails', async () => {
      const s = setup({ GITHUB_WEBHOOK_SECRET: SECRET, DISABLE_QUEUES: 'true' });
      s.syncService.syncPullRequests.mockRejectedValue(new Error('gh down'));
      await expect(call(s, prPayload())).rejects.toThrow('gh down');
      expect(s.prisma.githubWebhookDelivery.delete).toHaveBeenCalledWith({
        where: { deliveryId: 'd1' },
      });
    });

    it('records the delivery BEFORE enqueueing', async () => {
      const s = setup();
      const order: string[] = [];
      s.prisma.githubWebhookDelivery.create.mockImplementation(async () => {
        order.push('create');
      });
      s.queue.enqueueSyncProject.mockImplementation(async () => {
        order.push('enqueue');
      });
      await call(s, prPayload());
      expect(order).toEqual(['create', 'enqueue', 'enqueue']);
    });

    it('deletes the delivery row if enqueue fails (so GitHub can redeliver)', async () => {
      const s = setup();
      s.queue.enqueueSyncProject.mockRejectedValue(new Error('redis down'));
      await expect(call(s, prPayload())).rejects.toThrow('redis down');
      expect(s.prisma.githubWebhookDelivery.delete).toHaveBeenCalledWith({
        where: { deliveryId: 'd1' },
      });
    });

    it('still rethrows the original error if releasing the delivery fails', async () => {
      const s = setup();
      s.queue.enqueueSyncProject.mockRejectedValue(new Error('redis down'));
      s.prisma.githubWebhookDelivery.delete.mockRejectedValue(new Error('db down'));
      await expect(call(s, prPayload())).rejects.toThrow('redis down');
    });

    it('treats a unique-constraint race on claim as duplicate without enqueueing', async () => {
      const s = setup();
      s.prisma.githubWebhookDelivery.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
      );
      expect(await call(s, prPayload())).toEqual({ ok: true, duplicate: true });
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
    });

    it('rethrows non-unique errors when claiming', async () => {
      const s = setup();
      s.prisma.githubWebhookDelivery.create.mockRejectedValue(new Error('db'));
      await expect(call(s, prPayload())).rejects.toThrow('db');
      expect(s.queue.enqueueSyncProject).not.toHaveBeenCalled();
    });
  });

  describe('recordDelivery race handling', () => {
    const p2002 = () =>
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });

    it('swallows unique-constraint errors from concurrent deliveries', async () => {
      const s = setup();
      s.prisma.githubWebhookDelivery.create.mockRejectedValue(p2002());
      expect(await call(s, { zen: 1 }, { event: 'ping' })).toEqual({ ok: true, ignored: true });
    });

    it('rethrows other known prisma errors and generic errors', async () => {
      const s = setup();
      s.prisma.githubWebhookDelivery.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('x', { code: 'P2000', clientVersion: 'x' }),
      );
      await expect(call(s, {}, { event: 'ping' })).rejects.toThrow('x');
      s.prisma.githubWebhookDelivery.create.mockRejectedValueOnce(new Error('boom'));
      await expect(call(s, {}, { event: 'ping' })).rejects.toThrow('boom');
    });
  });

  describe('assertRawBody', () => {
    it('throws when raw body missing and passes otherwise', () => {
      const s = setup();
      expect(() => s.svc.assertRawBody(undefined)).toThrow(InternalServerErrorException);
      expect(() => s.svc.assertRawBody(Buffer.from('x'))).not.toThrow();
    });
  });
});
