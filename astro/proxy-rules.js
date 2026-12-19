// What the bot's public timer port forwards to the survival controller (astro/supervisor.js).
//
// The port is exposed with no sign-in, so it forwards reads (the dashboard, the state, the results) and only
// the writes an admin makes with the controller's password. The bot's own calls to the controller (register,
// AI stopped) go to it inside the deployment, never through this port: from outside, anyone could relabel the
// bot's build or write their own text into the results.
const ADMIN_WRITES = new Set(['/auth/login', '/survival/reset', '/survival/results/clear']);

/** The path to forward to the controller, or null when the request stays out. */
export function forwardPath(method, url) {
    let parsed;
    try {
        parsed = new URL(url, 'http://controller');
    } catch {
        return null;
    }
    const path = parsed.pathname + parsed.search;
    if (method === 'GET' || method === 'HEAD') return path;
    // Exact paths only: the controller's router ignores case and a trailing slash, this doesn't.
    if (method === 'POST' && ADMIN_WRITES.has(parsed.pathname)) return path;
    return null;
}
