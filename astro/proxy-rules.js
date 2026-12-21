// What the bot's public timer port forwards to the survival controller (astro/supervisor.js).
//
// The port is exposed with no sign-in, so it forwards reads (the dashboard, the state, the results) and only
// the writes an admin makes after signing in. The bot's own calls to the controller (register, AI stopped) go
// to it inside the deployment, never through this port: from outside, anyone could relabel the bot's build or
// write their own text into the results.
//
// The admin's sign-in is checked here, not by the controller. Astropods passes only an input's default to a
// knowledge container, never a deploy-time value or a secret, so the controller keeps its built-in password.
// That password only works inside the deployment: from outside, POST /auth/login must carry the deployment's
// secret (CONTROLLER_ADMIN_PASSWORD), and the port then signs in to the controller with its own password.
import { timingSafeEqual } from 'node:crypto';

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

function same(a, b) {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * For a sign-in from outside: the body to send the controller, or null when the password is wrong.
 * `secret` is the deployment's admin password; without one, nobody signs in from outside.
 */
export function loginBody(raw, secret, controllerPassword) {
    if (!secret) return null;
    let password;
    try {
        password = JSON.parse(raw)?.password;
    } catch {
        return null;
    }
    if (typeof password !== 'string' || !same(password, secret)) return null;
    return JSON.stringify({ password: controllerPassword });
}
