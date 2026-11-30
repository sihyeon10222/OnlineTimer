// POST /api/write: every change to an existing timer (start, pause, passcode, unlock, delete) and
// sharing a live timer's link. None of these add rows beyond one per timer, and each is limited
// per timer in Convex. They do not count toward the hourly allowance for new timers.
// Convex refuses all of them unless they come from here with WRITE_GATE_SECRET.
import { makeFunctionReference } from 'convex/server';
import { convex, convexFailure, gateSecret, readCall, reply } from './_lib/backend.js';

const calls = {
    apply: makeFunctionReference('timers:apply'),
    setPin: makeFunctionReference('timers:setPin'),
    unlock: makeFunctionReference('timers:unlock'),
    remove: makeFunctionReference('timers:remove'),
    share: makeFunctionReference('timers:share')
};

export async function POST(request) {
    const call = await readCall(request, Object.keys(calls));
    if (call instanceof Response) return call;
    // Snapshot links add rows, so they only go through /api/gate.
    if (call.fn === 'share' && 'snapshot' in (call.args.destination ?? {})) return reply(400, { error: 'invalid' });

    const gate = gateSecret();
    try {
        const client = await convex(request);
        return reply(200, { value: await client.mutation(calls[call.fn], gate ? { ...call.args, gate } : call.args) });
    } catch (error) {
        return convexFailure(error);
    }
}
