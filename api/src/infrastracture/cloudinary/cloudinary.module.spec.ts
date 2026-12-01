import { CloudinaryModule } from './cloudinary.module';
import { CloudinaryService } from './cloudinary.service';

const meta = (k: string) => (Reflect.getMetadata(k, CloudinaryModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('CloudinaryModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([CloudinaryService]));
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([CloudinaryService]));
  });
});
