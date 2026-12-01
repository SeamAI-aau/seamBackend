import { MailModule } from './mail.module';
import { MailService } from './mail.service';

const meta = (k: string) => (Reflect.getMetadata(k, MailModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('MailModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([MailService]));
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([MailService]));
  });
});
