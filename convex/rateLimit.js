// Token buckets kept in the database. Convex functions do not see the caller's IP, so buckets are
// either global (caps how fast anyone can add rows) or per room (caps writes to one timer).
// A mutation reads and writes its bucket in the same transaction, so concurrent calls cannot
// both spend the last token. When a call is refused nothing is written: the mutation throws.
import { ConvexError } from 'convex/values';

export const LIMITS = {
    // New rows anyone can add: far above normal use, low enough that junk piles up slowly.
    create: { rate: 120, periodMs: 60_000, burst: 300 },
    snapshot: { rate: 120, periodMs: 60_000, burst: 300 },
    // One timer: quick clicking is fine, a script hammering it is not.
    share: { rate: 30, periodMs: 60_000, burst: 30 },
    apply: { rate: 5, periodMs: 1_000, burst: 20 },
    owner: { rate: 10, periodMs: 60_000, burst: 10 },
    unlock: { rate: 10, periodMs: 60_000, burst: 10 }
};

// Per-room buckets, removed along with their timer.
export const ROOM_LIMITS = ['share', 'apply', 'owner', 'unlock'];

// Pure: the bucket after `now`, spending one token if there is one.
export function takeToken(bucket, { rate, periodMs, burst }, now) {
    const elapsed = bucket ? Math.max(0, now - bucket.updatedAt) : 0;
    const tokens = bucket ? Math.min(burst, bucket.tokens + elapsed * rate / periodMs) : burst;
    if (tokens < 1) return { ok: false, retryAt: now + Math.ceil((1 - tokens) * periodMs / rate) };
    return { ok: true, tokens: tokens - 1 };
}

export async function consume(ctx, name, scope = '') {
    const key = scope ? `${name}:${scope}` : name;
    const now = Date.now();
    const bucket = await ctx.db.query('rateLimits').withIndex('by_key', index => index.eq('key', key)).unique();
    const result = takeToken(bucket, LIMITS[name], now);
    if (!result.ok) throw new ConvexError('rateLimited');
    if (bucket) await ctx.db.patch(bucket._id, { tokens: result.tokens, updatedAt: now });
    else await ctx.db.insert('rateLimits', { key, tokens: result.tokens, updatedAt: now });
}
