import { PrismaModule } from './prisma.module';
import { PrismaService } from './prisma.service';

jest.mock('./prisma.service', () => ({ PrismaService: class PrismaService {} }));

describe('PrismaModule', () => {
  it('is global and provides/exports PrismaService', () => {
    expect(Reflect.getMetadata('__module:global__', PrismaModule)).toBe(true);
    expect(Reflect.getMetadata('providers', PrismaModule)).toEqual([PrismaService]);
    expect(Reflect.getMetadata('exports', PrismaModule)).toEqual([PrismaService]);
  });
});
