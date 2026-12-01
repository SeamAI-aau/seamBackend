import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { InternalJiraController } from './internal-jira.controller';
import { ensureInternalServiceAuth } from '../../common/utils/internal-service-auth.util';

jest.mock('../../common/utils/internal-service-auth.util', () => ({ ensureInternalServiceAuth: jest.fn() }));

describe('InternalJiraController', () => {
  const setup = () => {
    const ctx = { getBoardContext: jest.fn().mockResolvedValue({ tasks: [], statuses: [] }) };
    return { ctrl: new InternalJiraController(ctx as never, {} as never), ctx };
  };
  beforeEach(() => jest.resetAllMocks());

  it('rejects bad credentials', () => {
    (ensureInternalServiceAuth as jest.Mock).mockImplementation(() => {
      throw new Error('bad');
    });
    expect(() => setup().ctrl.getContext('p', {})).toThrow(UnauthorizedException);
  });

  it('requires project_id', () => {
    expect(() => setup().ctrl.getContext('  ', {})).toThrow(BadRequestException);
    expect(() => setup().ctrl.getContext(undefined as never, {})).toThrow(BadRequestException);
  });

  it('returns board context for trimmed id', async () => {
    const s = setup();
    await expect(s.ctrl.getContext(' p1 ', {})).resolves.toEqual({ tasks: [], statuses: [] });
    expect(s.ctx.getBoardContext).toHaveBeenCalledWith('p1');
  });
});
