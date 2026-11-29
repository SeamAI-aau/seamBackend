import { BadRequestException, HttpException } from '@nestjs/common';
import { GlobalExceptionFilter } from './global-exception.filter';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

function setup() {
  const logger = { error: jest.fn(), warn: jest.fn() };
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ url: '/x', method: 'GET' }),
    }),
  };
  const filter = new GlobalExceptionFilter(logger as never);
  const run = (e: unknown) => filter.catch(e, host as never);
  return { logger, json, status, run };
}

describe('GlobalExceptionFilter', () => {
  it('maps AppException to its status, code and details (warn log)', () => {
    const { run, status, json, logger } = setup();
    run(new AppException(ErrorCode.CONFLICT, 'dup', 409, { f: 1 }));
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 409, message: 'dup', code: 'CONFLICT', details: { f: 1 }, path: '/x' }),
    );
    expect(logger.warn).toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('joins validation message arrays', () => {
    const { run, json } = setup();
    run(new BadRequestException({ message: ['a bad', 'b bad'] }));
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, message: 'a bad; b bad' }));
  });

  it('handles string HttpException responses', () => {
    const { run, json } = setup();
    run(new HttpException('teapot', 418));
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 418, message: 'teapot' }));
  });

  it('returns 500 and logs error for unknown errors', () => {
    const { run, status, json, logger } = setup();
    run(new Error('boom'));
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500, message: 'boom' }));
    expect(logger.error).toHaveBeenCalled();
  });

  it('returns generic message for non-Error throwables', () => {
    const { run, json } = setup();
    run('weird');
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500, message: 'Internal server error' }));
  });
});
