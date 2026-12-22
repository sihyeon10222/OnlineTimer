import { mutationGeneric as mutation, queryGeneric as query } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { ACCESS_KEY, CONTROL_PIN, MAX_DURATION_MS, MAX_NAME, ROOM_ID, SHARE_CODE, createTimerState, isDateTime, transitionTimer } from '../shared/timer-model.js';
import { mode, phase } from './schema.js';
import { decodeSnapshot } from '../shared/legacy.js';
import { LIMITS, ROOM_LIMITS, admitCaller, checkGate, consume, needsHumanCheck, tokensLeft } from './rateLimit.js';

const access = { roomId: v.string(), key: v.string() };
const PIN_ATTEMPTS = 5;
const PIN_LOCK_MS = 10 * 60 * 1000;
const PIN_LOCK_MAX_MS = 24 * 60 * 60 * 1000;
const MAX_SNAPSHOT = 2048;

// Each lock in a row lasts twice as long as the last: 10 min, 20, 40, … up to a day.
function pinLockMs(locks) {
    return Math.min(PIN_LOCK_MAX_MS, PIN_LOCK_MS * 2 ** Math.max(0, locks - 1));
}

// Reject oversized strings before hashing or querying with them. Every id, key, code and pin
// matched by a pattern is far shorter than this; free text has its own limit.
function capped(...values) {
    if (values.some(value => typeof value === 'string' && value.length > 128)) throw new ConvexError('invalid');
}

function findTimer(ctx, roomId) {
    return ctx.db.query('timers').withIndex('by_room', index => index.eq('roomId', roomId)).unique();
}

function publicTimer(timer) {
    const { roomId, revision, name, mode, durationMs, targetAt, phase, valueMs, anchorAt, startedAt } = timer;
    return { roomId, revision, name, mode, durationMs, targetAt, phase, valueMs, anchorAt, startedAt };
}

// What clients see: the public state plus whether a passcode can unlock control. Never stored.
function clientTimer(timer, stored = timer) {
    return { ...publicTimer(timer), hasPin: Boolean(stored.pinHash) };
}

async function digest(value) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

async function hashKey(key) {
    return Array.from(await digest(key), byte => byte.toString(16).padStart(2, '0')).join('');
}

function shareByHash(ctx, codeHash) {
    return ctx.db.query('shareLinks').withIndex('by_code', index => index.eq('codeHash', codeHash)).unique();
}

function hashPin(roomId, pin) {
    return hashKey(`pin:${roomId}:${pin}`);
}

async function matchingTimer(ctx, { roomId, key }) {
    if (!ROOM_ID.test(roomId)) return null;
    if (SHARE_CODE.test(key)) {
        const [link, timer] = await Promise.all([hashKey(key).then(codeHash => shareByHash(ctx, codeHash)), findTimer(ctx, roomId)]);
        const target = link?.target;
        if (target?.roomId !== roomId || (target.role !== 'control' && target.role !== 'manage')) return null;
        // Grants issued for a passcode end when the passcode is changed or removed.
        if (timer && target.pinVersion !== undefined && target.pinVersion !== timer.pinVersion) return null;
        return timer;
    }

    if (!ACCESS_KEY.test(key)) return null;
    const [timer, accessHash] = await Promise.all([findTimer(ctx, roomId), hashKey(key)]);
    return timer && timer.accessHash === accessHash ? timer : null;
}

function privateRole(timer) {
    return timer.mode === 'deadline' ? 'manage' : 'control';
}

async function saveShare(ctx, target, seed) {
    const bytes = (await digest(seed)).subarray(0, 16);
    const code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const codeHash = await hashKey(code);
    const existing = await shareByHash(ctx, codeHash);
    if (!existing) await ctx.db.insert('shareLinks', { codeHash, target });
    else if (existing.target.role !== target.role || existing.target.roomId !== target.roomId
        || existing.target.snapshot !== target.snapshot || existing.target.pinVersion !== target.pinVersion) {
        throw new ConvexError('collision');
    }
    return code;
}

export const share = mutation({
    args: {
        destination: v.union(
            v.object({ roomId: v.string(), key: v.optional(v.string()) }),
            v.object({ snapshot: v.string(), nonce: v.string() })
        ),
        gate: v.optional(v.string())
    },
    handler: async (ctx, { destination, gate }) => {
        checkGate(gate);
        if ('snapshot' in destination) {
            const { snapshot, nonce } = destination;
            capped(nonce);
            if (snapshot.length > MAX_SNAPSHOT || !ROOM_ID.test(nonce) || !decodeSnapshot(snapshot, Date.now())) {
                throw new ConvexError('invalid');
            }
            await consume(ctx, 'snapshot');
            await consume(ctx, 'snapshotDaily');
            return saveShare(ctx, { role: 'snapshot', snapshot }, `share:snapshot:${nonce}:${snapshot}`);
        }

        const { roomId, key } = destination;
        capped(roomId, key);
        if (!ROOM_ID.test(roomId)) throw new ConvexError('invalid');
        const timer = key === undefined ? await findTimer(ctx, roomId) : await matchingTimer(ctx, { roomId, key });
        if (!timer) throw new ConvexError('forbidden');
        await consume(ctx, 'share', roomId);

        if (key && SHARE_CODE.test(key)) return key;
        // Owners share the view link; control is handed out by passcode.
        const role = key ? privateRole(timer) : 'view';
        return saveShare(ctx, { role, roomId }, `share:${role}:${roomId}:${key ?? ''}`);
    }
});

export const resolveShare = query({
    args: { code: v.string() },
    handler: async (ctx, { code }) => {
        if (!SHARE_CODE.test(code)) return null;
        return (await shareByHash(ctx, await hashKey(code)))?.target ?? null;
    }
});

async function readTimer(ctx, roomId) {
    const timer = ROOM_ID.test(roomId) ? await findTimer(ctx, roomId) : null;
    return timer ? clientTimer(timer) : null;
}

export const get = query({
    args: { roomId: v.string() },
    handler: (ctx, { roomId }) => readTimer(ctx, roomId)
});

// The saved list asks after all its server timers in one question (it shows at most this many).
const MANY_LIMIT = 20;
export const getMany = query({
    args: { roomIds: v.array(v.string()) },
    handler: (ctx, { roomIds }) => {
        if (roomIds.length > MANY_LIMIT) throw new ConvexError('invalid');
        return Promise.all(roomIds.map(roomId => readTimer(ctx, roomId)));
    }
});

// Opening a short link, and its preview: where the link leads and, for a live timer, the timer
// itself, in one question. Nothing here that resolveShare and get do not already answer.
export const card = query({
    args: { code: v.string() },
    handler: async (ctx, { code }) => {
        if (!SHARE_CODE.test(code)) return null;
        const target = (await shareByHash(ctx, await hashKey(code)))?.target;
        if (!target) return null;
        return { target, timer: target.role === 'snapshot' ? null : await readTimer(ctx, target.roomId) };
    }
});

export const authorize = query({
    args: access,
    handler: async (ctx, args) => {
        const timer = await matchingTimer(ctx, args);
        return timer ? privateRole(timer) : null;
    }
});

// Called by /api/gate before each new row, with a hash of the caller's address. Decides whether
// the caller is over its hourly allowance, or must first prove it is a person (see
// needsHumanCheck). A request that still has to pass the check is not counted.
export const admit = mutation({
    args: {
        caller: v.string(),
        kind: v.union(v.literal('create'), v.literal('snapshot')),
        human: v.boolean(),
        oddClient: v.boolean(),
        gate: v.optional(v.string())
    },
    handler: async (ctx, { caller, kind, human, oddClient, gate }) => {
        checkGate(gate);
        if (!/^[0-9a-f]{64}$/.test(caller)) throw new ConvexError('invalid');
        const key = `caller:${caller}`;
        const now = Date.now();
        const row = await ctx.db.query('rateLimits').withIndex('by_key', index => index.eq('key', key)).unique();
        const result = admitCaller(row, now);
        if (!result.ok) return { ok: false, reason: 'limit', retryAt: result.retryAt };

        if (!human) {
            const bucket = name => ctx.db.query('rateLimits').withIndex('by_key', index => index.eq('key', name)).unique();
            const daily = `${kind}Daily`;
            const [minute, day] = await Promise.all([bucket(kind), bucket(daily)]);
            const check = needsHumanCheck({
                callerCount: result.bucket.tokens - 1,
                minuteLeft: tokensLeft(minute, LIMITS[kind], now),
                dayLeft: tokensLeft(day, LIMITS[daily], now),
                minuteLimit: LIMITS[kind],
                dayLimit: LIMITS[daily],
                oddClient
            });
            if (check) return { ok: false, reason: 'challenge' };
        }

        if (row) await ctx.db.patch(row._id, result.bucket);
        else await ctx.db.insert('rateLimits', { key, ...result.bucket });
        return { ok: true };
    }
});

export const clock = query({
    args: { nonce: v.string() },
    handler: (_ctx, { nonce }) => {
        if (!ROOM_ID.test(nonce)) throw new ConvexError('invalid');
        return Date.now();
    }
});

export const create = mutation({
    args: {
        ...access,
        name: v.string(),
        mode,
        pin: v.optional(v.string()),
        durationMs: v.optional(v.number()),
        targetAt: v.optional(v.number()),
        seed: v.optional(v.object({
            phase,
            valueMs: v.number(),
            anchorAt: v.number(),
            startedAt: v.number()
        })),
        gate: v.optional(v.string())
    },
    handler: async (ctx, { roomId, key, name, mode, pin, durationMs, targetAt, seed, gate }) => {
        checkGate(gate);
        capped(roomId, key, pin);
        if (!ROOM_ID.test(roomId) || !ACCESS_KEY.test(key) || name.length > MAX_NAME
            || /\p{Cc}/u.test(name)) throw new ConvexError('invalid');
        if (pin !== undefined && !CONTROL_PIN.test(pin)) throw new ConvexError('invalidPin');

        const [accessHash, previous] = await Promise.all([hashKey(key), findTimer(ctx, roomId)]);
        if (previous) {
            if (previous.accessHash !== accessHash) throw new ConvexError('collision');
            return clientTimer(previous);
        }
        await consume(ctx, 'create');
        await consume(ctx, 'createDaily');

        const now = Date.now();
        if (mode === 'duration' && (!Number.isInteger(durationMs) || durationMs < 1000 || durationMs > MAX_DURATION_MS)) {
            throw new ConvexError('invalidDuration');
        }
        if ((mode === 'deadline' || mode === 'scheduled') && !isDateTime(targetAt)) {
            throw new ConvexError('invalidDate');
        }
        if (mode === 'deadline' && !seed && targetAt <= now) throw new ConvexError('futureRequired');

        const state = createTimerState({ name: name.trim(), mode, durationMs, targetAt }, now);
        if (seed) {
            const maxValue = mode === 'duration' ? durationMs : 8.64e15;
            if (!isDateTime(seed.valueMs) || seed.valueMs > maxValue || !isDateTime(seed.anchorAt)
                || !isDateTime(seed.startedAt) || (seed.phase === 'running' && !seed.anchorAt && mode !== 'deadline')) {
                throw new ConvexError('invalid');
            }
            if (mode !== 'deadline') Object.assign(state, seed);
        }

        const timer = { ...state, roomId, accessHash, revision: 0 };
        if (pin !== undefined) Object.assign(timer, { pinHash: await hashPin(roomId, pin), pinVersion: 1 });
        await ctx.db.insert('timers', timer);
        return clientTimer(timer);
    }
});

const command = v.union(
    v.object({ type: v.literal('start') }),
    v.object({ type: v.literal('pause') }),
    v.object({ type: v.literal('reset') }),
    v.object({ type: v.literal('restart') }),
    v.object({ type: v.literal('setDeadline'), targetAt: v.number() }),
    v.object({ type: v.literal('edit'), name: v.string(), targetAt: v.optional(v.number()) })
);

// Why a command could not be applied: a new end time in the past, a name too long, or anything else.
function invalidReason(command, timer) {
    if (command.type === 'edit' && command.name.trim().length > MAX_NAME) return 'tooLongName';
    const newEnd = command.type === 'setDeadline' || (command.type === 'edit' && command.targetAt !== undefined);
    return newEnd && timer.mode === 'deadline' ? 'futureRequired' : 'invalidAction';
}

export const apply = mutation({
    args: { ...access, expectedRevision: v.number(), command, gate: v.optional(v.string()) },
    handler: async (ctx, { gate, ...args }) => {
        checkGate(gate);
        capped(args.roomId, args.key);
        const timer = await matchingTimer(ctx, args);
        if (!timer) throw new ConvexError('forbidden');
        await consume(ctx, 'apply', args.roomId);
        if (timer.revision !== args.expectedRevision) {
            return { applied: false, reason: 'conflict', timer: clientTimer(timer) };
        }

        const now = Date.now();
        const next = transitionTimer(publicTimer(timer), args.command, now);
        if (!next) {
            const reason = invalidReason(args.command, timer);
            return { applied: false, reason, timer: clientTimer(timer) };
        }

        next.revision += 1;
        await ctx.db.patch(timer._id, next);
        return { applied: true, timer: clientTimer(next, timer) };
    }
});

// Owner only (the creator's private key): set, change or remove the control passcode.
export const setPin = mutation({
    args: { ...access, pin: v.union(v.string(), v.null()), gate: v.optional(v.string()) },
    handler: async (ctx, { roomId, key, pin, gate }) => {
        checkGate(gate);
        capped(roomId, key, pin);
        if (!ACCESS_KEY.test(key)) throw new ConvexError('forbidden');
        const timer = await matchingTimer(ctx, { roomId, key });
        if (!timer) throw new ConvexError('forbidden');
        if (pin !== null && !CONTROL_PIN.test(pin)) throw new ConvexError('invalidPin');
        await consume(ctx, 'owner', roomId);
        await ctx.db.patch(timer._id, {
            pinHash: pin === null ? undefined : await hashPin(roomId, pin),
            pinVersion: (timer.pinVersion ?? 0) + 1,
            pinFailures: 0,
            pinLockedUntil: undefined,
            pinLocks: undefined
        });
        return { hasPin: pin !== null };
    }
});

// Anyone with the view link: trade the passcode for a control link. Failures are counted and
// returned (not thrown) so the count is saved; five misses lock the room, for ten minutes the
// first time and twice as long each time after, until the right passcode is entered.
export const unlock = mutation({
    args: { roomId: v.string(), pin: v.string(), gate: v.optional(v.string()) },
    handler: async (ctx, { roomId, pin, gate }) => {
        checkGate(gate);
        capped(roomId, pin);
        const timer = ROOM_ID.test(roomId) ? await findTimer(ctx, roomId) : null;
        if (!timer) return { ok: false, reason: 'missing' };
        if (!timer.pinHash) return { ok: false, reason: 'noPin' };
        const now = Date.now();
        if (timer.pinLockedUntil && timer.pinLockedUntil > now) {
            return { ok: false, reason: 'locked', retryAt: timer.pinLockedUntil };
        }
        await consume(ctx, 'unlock', roomId);
        if (!CONTROL_PIN.test(pin) || timer.pinHash !== await hashPin(roomId, pin)) {
            const failures = (timer.pinLockedUntil ? 0 : timer.pinFailures ?? 0) + 1;
            if (failures >= PIN_ATTEMPTS) {
                const pinLocks = (timer.pinLocks ?? 0) + 1;
                const retryAt = now + pinLockMs(pinLocks);
                await ctx.db.patch(timer._id, { pinFailures: 0, pinLockedUntil: retryAt, pinLocks });
                return { ok: false, reason: 'locked', retryAt };
            }
            await ctx.db.patch(timer._id, { pinFailures: failures, pinLockedUntil: undefined });
            return { ok: false, reason: 'wrong', remaining: PIN_ATTEMPTS - failures };
        }
        if (timer.pinFailures || timer.pinLockedUntil || timer.pinLocks) {
            await ctx.db.patch(timer._id, { pinFailures: 0, pinLockedUntil: undefined, pinLocks: undefined });
        }
        const role = privateRole(timer);
        const target = { role, roomId, pinVersion: timer.pinVersion };
        const code = await saveShare(ctx, target, `share:pin:${roomId}:${timer.pinVersion}:${timer.accessHash}`);
        return { ok: true, code, role };
    }
});

// Owner only: delete the timer and every link that points at it. Viewers then see "missing".
export const remove = mutation({
    args: { ...access, gate: v.optional(v.string()) },
    handler: async (ctx, { roomId, key, gate }) => {
        checkGate(gate);
        capped(roomId, key);
        if (!ACCESS_KEY.test(key)) throw new ConvexError('forbidden');
        const timer = await matchingTimer(ctx, { roomId, key });
        if (!timer) {
            if (!ROOM_ID.test(roomId) || await findTimer(ctx, roomId)) throw new ConvexError('forbidden');
            return { removed: false };
        }
        await consume(ctx, 'owner', roomId);
        const [limits, links] = await Promise.all([
            Promise.all(ROOM_LIMITS.map(name => ctx.db.query('rateLimits').withIndex('by_key', index => index.eq('key', `${name}:${roomId}`)).unique())),
            ctx.db.query('shareLinks').withIndex('by_room', index => index.eq('target.roomId', roomId)).collect()
        ]);
        await Promise.all([...limits.filter(Boolean), ...links].map(row => ctx.db.delete(row._id)));
        await ctx.db.delete(timer._id);
        return { removed: true };
    }
});
