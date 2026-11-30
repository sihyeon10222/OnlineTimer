// Token buckets kept in the database. Convex functions do not see the caller's IP, so buckets are
// either global (caps how fast anyone can add rows) or per room (caps writes to one timer).
// A mutation reads and writes its bucket in the same transaction, so concurrent calls cannot
// both spend the last token. When a call is refused nothing is written: the mutation throws.
import { ConvexError } from 'convex/values';

export const LIMITS = {
    // New rows. Per-IP limits sit in front of these (the Vercel firewall on /api/gate); these
    // global caps are the backstop that keeps the free plan's storage and writes safe even if
    // many addresses join in. A day's worth stays well under a megabyte.
    create: { rate: 30, periodMs: 60_000, burst: 30 },
    createDaily: { rate: 500, periodMs: 86_400_000, burst: 500 },
    snapshot: { rate: 30, periodMs: 60_000, burst: 30 },
    snapshotDaily: { rate: 500, periodMs: 86_400_000, burst: 500 },
    // One timer: quick clicking is fine, a script hammering it is not.
    share: { rate: 30, periodMs: 60_000, burst: 30 },
    apply: { rate: 5, periodMs: 1_000, burst: 20 },
    owner: { rate: 10, periodMs: 60_000, burst: 10 },
    unlock: { rate: 10, periodMs: 60_000, burst: 10 }
};

// One caller (an IP, as seen by /api/gate): at most 60 new timers, stopwatches or snapshot links
// an hour. The hour starts at the caller's first request and the count resets when it ends.
// The Vercel firewall applies the same rule before the function even runs; this is the backstop
// that does not depend on the hosting plan. In these rows `tokens` is the count used and
// `updatedAt` the start of the hour.
export const CALLER_LIMIT = 60;
export const CALLER_WINDOW_MS = 60 * 60 * 1000;

// Pure: whether a caller may add a row now, and the row to store (null: leave it as it is).
export function admitCaller(bucket, now) {
    if (!bucket || now - bucket.updatedAt >= CALLER_WINDOW_MS || now < bucket.updatedAt) {
        return { ok: true, bucket: { tokens: 1, updatedAt: now } };
    }
    if (bucket.tokens < CALLER_LIMIT) return { ok: true, bucket: { tokens: bucket.tokens + 1, updatedAt: bucket.updatedAt } };
    return { ok: false, retryAt: bucket.updatedAt + CALLER_WINDOW_MS, bucket: null };
}

// Tokens left in a global bucket right now, without spending one.
export function tokensLeft(bucket, { rate, periodMs, burst }, now) {
    if (!bucket) return burst;
    return Math.min(burst, bucket.tokens + Math.max(0, now - bucket.updatedAt) * rate / periodMs);
}

// When a request for a new row must first pass a human check (captcha). Any one sign is enough:
// - this address has already made 10 this hour (people rarely do);
// - the whole site is creating fast: half the minute's or the day's allowance is gone, which is
//   what an attack spread over many addresses or VPNs looks like, so everyone is checked;
// - the request does not look like it came from a browser on this site.
export const SUSPECT_CALLER_COUNT = 10;

export function needsHumanCheck({ callerCount, minuteLeft, dayLeft, minuteLimit, dayLimit, oddClient }) {
    return oddClient
        || callerCount >= SUSPECT_CALLER_COUNT
        || minuteLeft < minuteLimit.burst / 2
        || dayLeft < dayLimit.burst / 2;
}

// Per-room buckets, removed along with their timer.
export const ROOM_LIMITS = ['share', 'apply', 'owner', 'unlock'];

// Pure: the bucket after `now`, spending one token if there is one.
export function takeToken(bucket, { rate, periodMs, burst }, now) {
    const elapsed = bucket ? Math.max(0, now - bucket.updatedAt) : 0;
    const tokens = bucket ? Math.min(burst, bucket.tokens + elapsed * rate / periodMs) : burst;
    if (tokens < 1) return { ok: false, retryAt: now + Math.ceil((1 - tokens) * periodMs / rate) };
    return { ok: true, tokens: tokens - 1 };
}

// Every write must come through the site's own functions (/api/gate for new rows, /api/write for
// the rest), which sit behind the Vercel firewall and the human check. They prove themselves with
// a secret shared through the WRITE_GATE_SECRET environment variable, checked before anything is
// read. Without the variable (local development, previews) the check is off.
export function checkGate(gate) {
    const secret = process.env.WRITE_GATE_SECRET;
    if (!secret) return;
    let diff = typeof gate === 'string' && gate.length === secret.length ? 0 : 1;
    for (let i = 0; i < secret.length; i += 1) diff |= secret.charCodeAt(i) ^ (gate?.charCodeAt?.(i) ?? 0);
    if (diff) throw new ConvexError('forbidden');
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
