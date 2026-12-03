import { prisma } from "../db";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

/**
 * PostgreSQL-backed sliding-window rate limiter with in-memory fallback when
 * running isolated unit checks without DB connectivity.
 */
const memoryBuckets = new Map<string, { count: number; expiresAt: number }>();

export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  useMemoryFallback = false
): Promise<RateLimitResult> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + windowSeconds * 1000);

  if (useMemoryFallback) {
    const existing = memoryBuckets.get(key);
    if (!existing || existing.expiresAt <= now.getTime()) {
      memoryBuckets.set(key, { count: 1, expiresAt: expiresAt.getTime() });
      return { allowed: true, remaining: Math.max(0, limit - 1), resetAt: expiresAt };
    }
    existing.count += 1;
    return {
      allowed: existing.count <= limit,
      remaining: Math.max(0, limit - existing.count),
      resetAt: new Date(existing.expiresAt),
    };
  }

  const existing = await prisma.rateLimitBucket.findUnique({ where: { key } });
  if (!existing || existing.expiresAt <= now) {
    await prisma.rateLimitBucket.upsert({
      where: { key },
      update: { count: 1, windowStart: now, expiresAt },
      create: { key, count: 1, windowStart: now, expiresAt },
    });
    return { allowed: true, remaining: Math.max(0, limit - 1), resetAt: expiresAt };
  }

  const updated = await prisma.rateLimitBucket.update({
    where: { key },
    data: { count: { increment: 1 } },
  });

  return {
    allowed: updated.count <= limit,
    remaining: Math.max(0, limit - updated.count),
    resetAt: updated.expiresAt,
  };
}
