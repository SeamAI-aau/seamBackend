import { JwtServiceAdapter } from './jwt.service';

describe('JwtServiceAdapter', () => {
  const nest = { signAsync: jest.fn(), verifyAsync: jest.fn() };
  const adapter = new JwtServiceAdapter(nest as never);
  const payload = { sub: 'u1', email: 'a@b.com', role: 'DEVELOPER' } as never;

  it('delegates sign to signAsync with options', async () => {
    nest.signAsync.mockResolvedValue('tok');
    await expect(adapter.sign(payload, { expiresIn: '1m' })).resolves.toBe('tok');
    expect(nest.signAsync).toHaveBeenCalledWith(payload, { expiresIn: '1m' });
  });

  it('delegates verify to verifyAsync and propagates failures', async () => {
    nest.verifyAsync.mockResolvedValueOnce({ sub: 'u1' });
    await expect(adapter.verify('tok')).resolves.toEqual({ sub: 'u1' });
    nest.verifyAsync.mockRejectedValueOnce(new Error('expired'));
    await expect(adapter.verify('bad')).rejects.toThrow('expired');
  });
});
