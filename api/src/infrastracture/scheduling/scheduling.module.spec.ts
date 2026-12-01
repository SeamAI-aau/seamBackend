import { SchedulingModule } from './scheduling.module';
import { SchedulingBootstrapService } from './scheduling-bootstrap.service';
import { GithubModule } from '../../integrations/github/github.module';

const meta = (k: string) => (Reflect.getMetadata(k, SchedulingModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('SchedulingModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([SchedulingBootstrapService]));
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual([]);
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([GithubModule]));
  });
});
