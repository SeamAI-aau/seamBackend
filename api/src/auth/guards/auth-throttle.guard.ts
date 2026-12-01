import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

type Bucket = { count: number; resetAt: number };

/**
 * Simple in-memory rate limit for auth endpoints (per IP).
 * Use @nestjs/throttler at the edge in production if you prefer Redis-backed limits.
 */
@Injectable()
export class AuthThrottleGuard implements CanActivate {
  private static readonly buckets = new Map<string, Bucket>();
  private static readonly SWEEP_THRESHOLD = 1000;
  private static readonly SWEEP_INTERVAL_MS = 60_000;
  private static lastSweep = 0;
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests = 10, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const key = this.resolveKey(req);
    const now = Date.now();
    this.sweepIfNeeded(now);
    const existing = AuthThrottleGuard.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      AuthThrottleGuard.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    if (existing.count >= this.maxRequests) {
      throw new HttpException(
        'Too many requests. Please wait a moment and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    existing.count += 1;
    return true;
  }

  /** Opportunistically purges expired buckets so the map cannot grow without bound. */
  private sweepIfNeeded(now: number): void {
    const buckets = AuthThrottleGuard.buckets;
    if (buckets.size < AuthThrottleGuard.SWEEP_THRESHOLD && now - AuthThrottleGuard.lastSweep < AuthThrottleGuard.SWEEP_INTERVAL_MS) {
      return;
    }
    AuthThrottleGuard.lastSweep = now;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  /**
   * Never trusts the client-supplied X-Forwarded-For header directly: `req.ip` is resolved by
   * Express according to the app's `trust proxy` setting (see main.ts).
   */
  private resolveKey(req: Request): string {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
}
