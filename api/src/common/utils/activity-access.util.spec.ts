import { Role } from '@prisma/client';
import {
  canViewTeamPerformanceActivity,
  resolvePerformanceActivityUserId,
} from './activity-access.util';
import { AppException } from '../errors/app.exception';

const user = (role: Role, userId = 'u1') => ({ userId, role }) as never;
const access = (o: Partial<{ isOwner: boolean; isMember: boolean }> = {}) => ({
  ownerId: 'owner',
  isOwner: false,
  isMember: false,
  ...o,
});

describe('activity access', () => {
  it('only scrum masters in the project can view team activity', () => {
    expect(canViewTeamPerformanceActivity(user(Role.SCRUM_MASTER), access({ isMember: true }))).toBe(true);
    expect(canViewTeamPerformanceActivity(user(Role.SCRUM_MASTER), access({ isOwner: true }))).toBe(true);
    expect(canViewTeamPerformanceActivity(user(Role.SCRUM_MASTER), access())).toBe(false);
    expect(canViewTeamPerformanceActivity(user(Role.DEVELOPER), access({ isOwner: true }))).toBe(false);
  });

  describe('resolvePerformanceActivityUserId', () => {
    it('scrum masters may omit or choose a user', () => {
      const a = access({ isMember: true });
      expect(resolvePerformanceActivityUserId(user(Role.SCRUM_MASTER), a)).toBeUndefined();
      expect(resolvePerformanceActivityUserId(user(Role.SCRUM_MASTER), a, 'u2')).toBe('u2');
    });

    it('developers are pinned to themselves', () => {
      const a = access({ isMember: true });
      expect(resolvePerformanceActivityUserId(user(Role.DEVELOPER), a)).toBe('u1');
      expect(resolvePerformanceActivityUserId(user(Role.DEVELOPER), a, 'u1')).toBe('u1');
    });

    it('developers cannot request another user (403)', () => {
      try {
        resolvePerformanceActivityUserId(user(Role.DEVELOPER), access({ isMember: true }), 'u2');
        fail('should throw');
      } catch (e) {
        expect(e).toBeInstanceOf(AppException);
        expect((e as AppException).getStatus()).toBe(403);
      }
    });
  });
});
