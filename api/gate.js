// POST /api/gate: the only way to add rows (a new timer or stopwatch, or a snapshot share link).
//
// In order, for every request:
// 1. The Vercel firewall: at most 60 an hour per IP, before this function runs.
// 2. Here: same-site JSON only. If the caller sent a captcha answer, Cloudflare checks it.
// 3. Convex (timers:admit): at most 60 an hour per caller (an IPv4 address or an IPv6 /64), and a
//    human check first when an attack is suspected (see needsHumanCheck).
// 4. Convex create/share: the site-wide limits (30 a minute, 500 a day), then the write.
// Convex refuses all of this unless it comes from here with WRITE_GATE_SECRET.
import { makeFunctionReference } from 'convex/server';
import { callerId, captchaKeys, convex, convexFailure, gateSecret, oddClient, readCall, reply, verifyCaptcha } from './_lib/backend.js';

const admit = makeFunctionReference('timers:admit');
const calls = {
    create: makeFunctionReference('timers:create'),
    snapshot: makeFunctionReference('timers:share')
};

export async function POST(request) {
    const call = await readCall(request, Object.keys(calls));
    if (call instanceof Response) return call;
    // Snapshot links only: sharing a live timer never adds a row and goes through /api/write.
    if (call.fn === 'snapshot' && !('snapshot' in (call.args.destination ?? {}))) return reply(400, { error: 'invalid' });

    const keys = captchaKeys();
    const answered = call.captcha !== undefined;
    const human = keys ? answered && await verifyCaptcha(call.captcha, call.fn, request) : true;
    // A wrong or reused answer: ask again rather than counting the request.
    if (keys && answered && !human) return reply(401, { error: 'challenge', siteKey: keys.siteKey, failed: true });

    const gate = gateSecret();
    const { captcha: _ignored, ...rest } = call;
    const args = gate ? { ...rest.args, gate } : rest.args;
    try {
        const client = await convex(request);
        const admitted = await client.mutation(admit, {
            caller: callerId(request),
            kind: call.fn,
            human,
            oddClient: oddClient(request),
            ...(gate ? { gate } : {})
        });
        if (!admitted.ok && admitted.reason === 'challenge') return reply(401, { error: 'challenge', siteKey: keys.siteKey });
        if (!admitted.ok) return reply(429, { error: 'blocked', retryAt: admitted.retryAt });
        return reply(200, { value: await client.mutation(calls[call.fn], args) });
    } catch (error) {
        return convexFailure(error);
    }
}
