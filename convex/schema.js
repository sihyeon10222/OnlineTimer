import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const mode = v.union(v.literal('duration'), v.literal('deadline'), v.literal('immediate'), v.literal('scheduled'));
export const phase = v.union(v.literal('ready'), v.literal('running'), v.literal('paused'));

export default defineSchema({
    timers: defineTable({
        roomId: v.string(),
        accessHash: v.string(),
        revision: v.number(),
        name: v.string(),
        mode,
        durationMs: v.number(),
        targetAt: v.number(),
        phase,
        valueMs: v.number(),
        anchorAt: v.number(),
        startedAt: v.number(),
        // Control passcode. pinVersion changes on every set/clear so earlier grants stop working.
        pinHash: v.optional(v.string()),
        pinVersion: v.optional(v.number()),
        pinFailures: v.optional(v.number()),
        pinLockedUntil: v.optional(v.number()),
        // How many times the passcode has locked in a row; each lock lasts twice as long.
        pinLocks: v.optional(v.number())
    }).index('by_room', ['roomId']),
    // Token buckets (see rateLimit.js), keyed by limit name and, for per-room limits, roomId.
    rateLimits: defineTable({
        key: v.string(),
        tokens: v.number(),
        updatedAt: v.number(),
        // Per-caller buckets only (key "caller:<hash>"): refused outright until this time.
        blockedUntil: v.optional(v.number())
    }).index('by_key', ['key']),
    shareLinks: defineTable({
        codeHash: v.string(),
        target: v.union(
            v.object({ role: v.literal('snapshot'), snapshot: v.string() }),
            v.object({
                role: v.union(v.literal('view'), v.literal('control'), v.literal('manage')),
                roomId: v.string(),
                pinVersion: v.optional(v.number())
            })
        )
    }).index('by_code', ['codeHash']).index('by_room', ['target.roomId'])
});
