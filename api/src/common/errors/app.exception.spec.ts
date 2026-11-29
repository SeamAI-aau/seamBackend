import { AppException } from './app.exception';
import { ErrorCode } from './error-codes';

describe('AppException', () => {
  it('exposes status, error code, and structured body', () => {
    const ex = new AppException(ErrorCode.NOT_FOUND, 'missing', 404, { id: '1' });
    expect(ex.getStatus()).toBe(404);
    expect(ex.errorCode).toBe(ErrorCode.NOT_FOUND);
    expect(ex.getResponse()).toEqual({ error: 'NOT_FOUND', message: 'missing', details: { id: '1' } });
  });
});
