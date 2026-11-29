import type { PrismaService } from '../prisma.service';

type Fn = jest.Mock;
export type MockPrisma = Record<string, Record<string, Fn>> & { $transaction: Fn };

/** Lazily creates jest.fn() for any `prisma.<model>.<method>` access. */
export function createMockPrisma(): { prisma: MockPrisma; service: PrismaService } {
  const models: Record<string, Record<string, Fn>> = {};
  const root: Record<string, unknown> = { $transaction: jest.fn().mockResolvedValue([]) };
  const prisma = new Proxy(root, {
    get(target, model: string) {
      if (model in target) return target[model];
      return (models[model] ??= new Proxy({} as Record<string, Fn>, {
        get(m, method: string) {
          return (m[method] ??= jest.fn());
        },
      }));
    },
  }) as unknown as MockPrisma;
  return { prisma, service: prisma as unknown as PrismaService };
}
