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
import { createHash, timingSafeEqual } from 'node:crypto';

const ADMIN_WRITES = new Set(['/auth/login', '/survival/reset', '/survival/results/clear']);

/** The path to forward to the controller, or null when the request stays out. */
export function forwardPath(method, url) {
    let parsed;
    try {
        parsed = new URL(url, 'http://controller');
    } catch {
        return null;
    }
    if (method === 'GET' || method === 'HEAD') return parsed.pathname + parsed.search;
    // Exact paths only: the controller's router ignores case and a trailing slash, this doesn't. And no
    // query: none of these take one, and the supervisor picks out the sign-in by this path, so
    // /auth/login?x must not slip past it to the controller unchecked.
    if (method === 'POST' && ADMIN_WRITES.has(parsed.pathname)) return parsed.pathname;
    return null;
}

// Compares digests, which are always the same length, so the time taken says nothing about the secret's length.
function same(a, b) {
    const digest = (s) => createHash('sha256').update(String(s)).digest();
    return timingSafeEqual(digest(a), digest(b));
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
