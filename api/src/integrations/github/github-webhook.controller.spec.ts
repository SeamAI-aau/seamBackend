import { GithubWebhookController } from './github-webhook.controller';

describe('GithubWebhookController', () => {
  const setup = () => {
    const svc = {
      assertRawBody: jest.fn(),
      handleWebhook: jest.fn().mockResolvedValue({ ok: true, queued: true, projectIds: 1 }),
    };
    return { ctrl: new GithubWebhookController(svc as never), svc };
  };

  it('asserts raw body then delegates with headers', async () => {
    const s = setup();
    const rawBody = Buffer.from('{"a":1}');
    const req = { rawBody };
    const r = await s.ctrl.handleWebhook(req as never, 'sha256=abc', 'd1', 'push');
    expect(r).toEqual({ ok: true, queued: true, projectIds: 1 });
    expect(s.svc.assertRawBody).toHaveBeenCalledWith(rawBody);
    expect(s.svc.handleWebhook).toHaveBeenCalledWith({
      rawBody,
      signature256: 'sha256=abc',
      deliveryId: 'd1',
      event: 'push',
    });
  });

  it('passes undefined headers through', async () => {
    const s = setup();
    const rawBody = Buffer.from('x');
    await s.ctrl.handleWebhook({ rawBody } as never, undefined, undefined, undefined);
    expect(s.svc.handleWebhook).toHaveBeenCalledWith({
      rawBody,
      signature256: undefined,
      deliveryId: undefined,
      event: undefined,
    });
  });

  it('does not call handleWebhook when raw body assertion throws', async () => {
    const s = setup();
    s.svc.assertRawBody.mockImplementation(() => {
      throw new Error('no raw body');
    });
    await expect(s.ctrl.handleWebhook({} as never, 'sig', 'd', 'push')).rejects.toThrow('no raw body');
    expect(s.svc.handleWebhook).not.toHaveBeenCalled();
  });
});
