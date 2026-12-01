import axios from 'axios';
import { JiraContextService } from './jira-context.service';
import { AppException } from '../../common/errors/app.exception';

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  isAxiosError: (e: { isAxiosError?: boolean } | undefined) => !!e?.isAxiosError,
}));

const get = (axios as unknown as { get: jest.Mock }).get;

describe('JiraContextService', () => {
  const setup = () => {
    const jira = {
      getValidAccessToken: jest.fn().mockResolvedValue({ accessToken: 'tok', cloudId: 'cl' }),
      getApiBaseUrl: jest.fn((c: string) => `https://base/${c}`),
    };
    const projects = { findById: jest.fn().mockResolvedValue({ id: 'p', ownerId: 'o', jiraProjectKey: ' PRJ ' }) };
    return { svc: new JiraContextService(jira as never, projects as never), jira, projects };
  };
  const axiosErr = (status?: number, data?: unknown) => ({ isAxiosError: true, response: status ? { status, data } : undefined });

  beforeEach(() => jest.resetAllMocks());

  it('throws 404 when project is missing', async () => {
    const s = setup();
    s.projects.findById.mockResolvedValue(null);
    await expect(s.svc.getBoardContext('p')).rejects.toMatchObject({ status: 404 });
  });

  it('returns empty context when no project key is linked', async () => {
    const s = setup();
    s.projects.findById.mockResolvedValue({ id: 'p', ownerId: 'o', jiraProjectKey: '  ' });
    expect(await s.svc.getBoardContext('p')).toEqual({ tasks: [], statuses: [] });
    expect(get).not.toHaveBeenCalled();
  });

  it('throws 400 when owner has not connected Jira', async () => {
    const s = setup();
    s.jira.getValidAccessToken.mockRejectedValue(new Error('Jira not connected'));
    const err = await s.svc.getBoardContext('p').catch((e) => e);
    expect(err).toBeInstanceOf(AppException);
    expect(err.getStatus()).toBe(400);
  });

  it('maps issues and de-duplicates statuses', async () => {
    const s = setup();
    get.mockResolvedValue({
      data: {
        issues: [
          {
            key: 'PRJ-1',
            fields: {
              summary: 'S',
              status: { name: 'To Do' },
              priority: { name: 'High' },
              assignee: { accountId: 'a1' },
              updated: 'u',
              created: 'c',
            },
          },
          { key: 'PRJ-2', fields: { status: { name: 'To Do' } } },
          { key: 'PRJ-3' },
        ],
      },
    });
    const res = await s.svc.getBoardContext('p');
    expect(get.mock.calls[0][0]).toBe('https://base/cl/search');
    expect(get.mock.calls[0][1].params.jql).toBe('project = PRJ ORDER BY updated DESC');
    expect(res.statuses).toEqual(['To Do']);
    expect(res.tasks[0]).toEqual({
      task_id: 'PRJ-1', title: 'S', current_status: 'To Do', priority: 'High',
      assigneeAccountId: 'a1', updatedAt: 'u', createdAt: 'c',
    });
    expect(res.tasks[1]).toMatchObject({ title: 'PRJ-2', priority: null, assigneeAccountId: null, updatedAt: null, createdAt: null });
    expect(res.tasks[2]).toMatchObject({ title: 'PRJ-3', current_status: '' });
  });

  it('handles a response without issues', async () => {
    const s = setup();
    get.mockResolvedValue({ data: {} });
    expect(await s.svc.getBoardContext('p')).toEqual({ tasks: [], statuses: [] });
  });

  it('maps Jira errorMessages for 4xx to 400', async () => {
    const s = setup();
    get.mockRejectedValue(axiosErr(401, { errorMessages: ['bad', 'worse'] }));
    const err = await s.svc.getBoardContext('p').catch((e) => e);
    expect(err.getStatus()).toBe(400);
    expect(err.getResponse().message).toBe('bad; worse');
  });

  it('maps 5xx to 502 with default message', async () => {
    const s = setup();
    get.mockRejectedValue(axiosErr(503, { errorMessages: [] }));
    const err = await s.svc.getBoardContext('p').catch((e) => e);
    expect(err.getStatus()).toBe(502);
    expect(err.getResponse().message).toBe('Failed to load Jira board context');
  });

  it('treats missing response (network error) as 502 and non-object data as default', async () => {
    const s = setup();
    get.mockRejectedValueOnce(axiosErr());
    expect((await s.svc.getBoardContext('p').catch((e) => e)).getStatus()).toBe(502);
    get.mockRejectedValueOnce(axiosErr(400, 'text'));
    expect((await s.svc.getBoardContext('p').catch((e) => e)).getStatus()).toBe(400);
  });

  it('rethrows non-axios errors', async () => {
    const s = setup();
    const boom = new Error('boom');
    get.mockRejectedValue(boom);
    await expect(s.svc.getBoardContext('p')).rejects.toBe(boom);
  });
});
