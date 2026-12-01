import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { IsOptional, IsString } from 'class-validator';
import { AtLeastOneField, hasAtLeastOneField } from './at-least-one-field.validator';

class Sample {
  @AtLeastOneField(['a', 'b'])
  readonly _c?: undefined;

  @IsOptional()
  @IsString()
  a?: string;

  @IsOptional()
  @IsString()
  b?: string;
}

describe('AtLeastOneField', () => {
  it('fails when the carrier is set by the client', async () => {
    const errors = await validate(plainToInstance(Sample, { a: 'x', _c: 'smuggled' }));
    expect(errors.map((e) => e.property)).toContain('_c');
  });

  it('fails for an empty object', async () => {
    const errors = await validate(plainToInstance(Sample, {}));
    expect(errors).toHaveLength(1);
    expect(Object.values(errors[0].constraints ?? {}).join()).toContain('At least one');
  });

  it('passes when the first field is set', async () => {
    expect(await validate(plainToInstance(Sample, { a: 'x' }))).toHaveLength(0);
  });

  it('passes when only the second field is set', async () => {
    expect(await validate(plainToInstance(Sample, { b: 'x' }))).toHaveLength(0);
  });

  it('treats empty string as present (other validators judge content)', async () => {
    expect(await validate(plainToInstance(Sample, { a: '' }))).toHaveLength(0);
  });

  it('still reports other constraint violations', async () => {
    const errors = await validate(plainToInstance(Sample, { a: 5 }));
    expect(errors.length).toBeGreaterThan(0);
  });

  describe('hasAtLeastOneField', () => {
    it('returns false for null / non-objects', () => {
      expect(hasAtLeastOneField(null, ['a'])).toBe(false);
      expect(hasAtLeastOneField('x', ['a'])).toBe(false);
    });
    it('ignores undefined values', () => {
      expect(hasAtLeastOneField({ a: undefined }, ['a'])).toBe(false);
      expect(hasAtLeastOneField({ a: null }, ['a'])).toBe(true);
    });
  });
});
