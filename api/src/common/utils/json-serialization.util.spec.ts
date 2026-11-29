import { installJsonBigIntSupport } from './json-serialization.util';

describe('installJsonBigIntSupport', () => {
  it('lets JSON.stringify serialize BigInt as a string and is idempotent', () => {
    installJsonBigIntSupport();
    installJsonBigIntSupport();
    expect(JSON.stringify({ id: BigInt('9007199254740993') })).toBe('{"id":"9007199254740993"}');
  });
});
