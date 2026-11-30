// POST /api/gate: the only way to add rows (a new live timer, or a snapshot share link). The
// Vercel firewall limits each IP here, which Convex cannot do because it never sees the caller's
// address. This function passes the call on with the secret that Convex requires for these writes.
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { convexUrl, requestOrigin } from './_lib/timer-card.js';

const MAX_BODY = 4096;
const calls = {
    create: makeFunctionReference('timers:create'),
    snapshot: makeFunctionReference('timers:share')
};

const reply = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

export async function POST(request) {
    const origin = requestOrigin(request);
    // Only the site's own pages call this. Browsers always send Origin on a cross-site POST.
    const from = request.headers.get('origin');
    if (from && from !== origin) return reply(403, { error: 'forbidden' });
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return reply(415, { error: 'invalid' });

    const text = await request.text();
    if (text.length > MAX_BODY) return reply(413, { error: 'invalid' });
    let call;
    try {
        call = JSON.parse(text);
    } catch {
        return reply(400, { error: 'invalid' });
    }
    const fn = calls[call?.fn];
    if (!fn || typeof call.args !== 'object' || call.args === null || Array.isArray(call.args)) {
        return reply(400, { error: 'invalid' });
    }
    // Snapshot links only: sharing a live timer never adds a row and goes straight to Convex.
    if (call.fn === 'snapshot' && !('snapshot' in (call.args.destination ?? {}))) return reply(400, { error: 'invalid' });

    const gate = process.env.WRITE_GATE_SECRET;
    const args = gate ? { ...call.args, gate } : call.args;
    try {
        const client = new ConvexHttpClient(await convexUrl(origin), {
            logger: false,
            fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(5000) })
        });
        return reply(200, { value: await client.mutation(fn, args) });
    } catch (error) {
        // Convex's own refusals (rateLimited, invalid, collision, …) pass through for the app's
        // messages; anything else is reported as unavailable without details.
        const data = typeof error?.data === 'string' ? error.data : null;
        return reply(data ? 400 : 502, { error: data ?? 'unavailable' });
    }
}
