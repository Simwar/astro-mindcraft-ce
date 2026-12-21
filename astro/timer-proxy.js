// The bot's public timer port (astro/supervisor.js): the survival controller's dashboard and API, and the
// bot's live state for the factory. The controller is inside the deployment; this port forwards only reads
// and an admin's actions (astro/proxy-rules.js).
//
// The port has no sign-in in front of it, so it also keeps anyone from tying it up: the controller's event
// stream is open to a few dozen dashboards at once, each for half an hour (a browser's EventSource reconnects
// by itself), and the admin's password can be tried only so often.
import http from 'node:http';
import { forwardPath, loginBody } from './proxy-rules.js';

export const LIMITS = {
    streams: 50, // dashboards following the controller's event stream at once
    streamMs: 30 * 60 * 1000, // how long one of them stays connected before it reconnects
    loginFailures: 10, // wrong passwords, from anyone, before sign-in pauses
    loginWindowMs: 60 * 1000, // ... within this long
};

/**
 * The port's HTTP server, not yet listening.
 * @param {object} o
 * @param {string} o.controller - the controller's URL inside the deployment
 * @param {string} o.adminSecret - the password an admin signs in with from outside; empty: nobody can
 * @param {string} o.controllerPassword - the controller's own admin password
 * @param {() => object} o.botState - the bot's live state, for GET /bot/state
 */
export function timerProxy({ controller, adminSecret, controllerPassword, botState, limits = {}, now = Date.now, log = () => {} }) {
    const target = new URL(controller);
    const lim = { ...LIMITS, ...limits };
    const streams = new Set();
    let failures = []; // when each recent wrong password came in

    const json = (res, status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
    };

    function forward(req, res, path) {
        const upstream = http.request({
            host: target.hostname,
            port: target.port || 80,
            method: req.method,
            path,
            headers: { ...req.headers, host: target.host },
        }, (up) => {
            if (!String(up.headers['content-type'] || '').startsWith('text/event-stream')) {
                res.writeHead(up.statusCode || 502, up.headers);
                up.pipe(res);
                return;
            }
            // The controller's event stream: held open for as long as the page stays.
            if (streams.size >= lim.streams) {
                up.destroy();
                json(res, 503, { error: 'Too many dashboards are open right now. Try again in a minute.' });
                return;
            }
            streams.add(res);
            const ends = setTimeout(() => {
                up.unpipe(res);
                up.destroy();
                res.end();
            }, lim.streamMs);
            res.on('close', () => {
                clearTimeout(ends);
                streams.delete(res);
            });
            res.writeHead(up.statusCode || 502, up.headers);
            up.pipe(res);
        });
        upstream.on('error', (e) => {
            if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end(`The survival controller is unreachable: ${e.message}`);
        });
        res.on('close', () => upstream.destroy()); // client gone: also ends a dashboard's event stream
        req.pipe(upstream);
    }

    // An admin's sign-in from outside: checked against the deployment's secret, then passed to the controller
    // with the controller's own password. The controller answers with the token the admin's actions carry.
    function signIn(req, res) {
        const t = now();
        failures = failures.filter((at) => t - at < lim.loginWindowMs);
        if (failures.length >= lim.loginFailures) {
            res.setHeader('Retry-After', String(Math.ceil((failures[0] + lim.loginWindowMs - t) / 1000)));
            json(res, 429, { error: 'Too many wrong passwords. Try again in a minute.' });
            req.resume();
            return;
        }
        const chunks = [];
        let size = 0;
        req.on('data', (c) => {
            size += c.length;
            if (size > 4096) req.destroy();
            else chunks.push(c);
        });
        req.on('end', () => {
            const body = loginBody(Buffer.concat(chunks).toString('utf8'), adminSecret, controllerPassword);
            if (body === null) {
                failures.push(now());
                if (failures.length === lim.loginFailures) log(`${lim.loginFailures} wrong admin passwords in a minute: sign-in paused`);
                json(res, 401, { error: 'Invalid password' });
                return;
            }
            const upstream = http.request({
                host: target.hostname,
                port: target.port || 80,
                method: 'POST',
                path: '/auth/login',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), host: target.host },
            }, (up) => {
                res.writeHead(up.statusCode || 502, up.headers);
                up.pipe(res);
            });
            upstream.on('error', (e) => {
                if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
                res.end(`The survival controller is unreachable: ${e.message}`);
            });
            upstream.end(body);
        });
    }

    return http.createServer((req, res) => {
        // The bot's own live state, for the factory. Everything else is the controller's.
        if (req.method === 'GET' && req.url === '/bot/state') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(botState()));
            return;
        }
        const path = forwardPath(req.method, req.url);
        if (path === null) {
            json(res, 403, { error: "Only reads and an admin's actions are open from outside the deployment." });
            req.resume();
            return;
        }
        // An admin write's path carries no query (proxy-rules.js), so every sign-in is checked here, never
        // forwarded as it came.
        if (req.method === 'POST' && path === '/auth/login') {
            signIn(req, res);
            return;
        }
        forward(req, res, path);
    });
}
