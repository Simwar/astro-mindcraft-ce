// The bot's public timer port (astro/timer-proxy.js), against a stand-in for the survival controller that
// records every request it gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { timerProxy } from '../astro/timer-proxy.js';

const SECRET = 'deploy-secret';
const BUILTIN = 'astrorules'; // the controller's own password: never good enough from outside

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup(options = {}) {
    const seen = [];
    const controller = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
            seen.push({ method: req.method, url: req.url, body });
            if (req.url === '/events') {
                res.writeHead(200, { 'Content-Type': 'text/event-stream' });
                res.write('data: {}\n\n');
                const beat = setInterval(() => res.write('data: {}\n\n'), 50);
                res.on('close', () => clearInterval(beat));
                return;
            }
            if (req.url === '/auth/login') {
                const ok = JSON.parse(body || '{}').password === BUILTIN;
                res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(ok ? { token: 'controller-token' } : { error: 'Invalid password' }));
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
        });
    });
    const controllerPort = await listen(controller);
    const proxy = timerProxy({
        controller: `http://127.0.0.1:${controllerPort}`,
        adminSecret: SECRET,
        controllerPassword: BUILTIN,
        botState: () => ({ bot: 'survivor' }),
        ...options,
    });
    const port = await listen(proxy);
    // Raw requests: fetch would tidy the paths this is about.
    const send = (method, path, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path, headers: body ? { 'Content-Type': 'application/json' } : {} }, (res) => {
            let text = '';
            res.on('data', (c) => { text += c; });
            res.on('end', () => resolve({ status: res.statusCode, text }));
        });
        req.on('error', reject);
        req.end(body);
    });
    const stream = (path = '/events') => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path }, resolve);
        req.on('error', reject);
        req.end();
    });
    const close = () => {
        proxy.closeAllConnections();
        controller.closeAllConnections();
        proxy.close();
        controller.close();
    };
    return { seen, send, stream, close };
}

const password = (p) => JSON.stringify({ password: p });
const logins = (seen) => seen.filter((r) => r.method === 'POST' && r.url.toLowerCase().includes('login'));

test("a sign-in with a query still needs the deployment's secret", async () => {
    const t = await setup();
    try {
        const sneaky = await t.send('POST', '/auth/login?x=1', password(BUILTIN));
        assert.equal(sneaky.status, 401);
        assert.deepEqual(logins(t.seen), [], "the controller's own password from outside never reaches it");

        const admin = await t.send('POST', '/auth/login?x=1', password(SECRET));
        assert.equal(admin.status, 200);
        assert.deepEqual(JSON.parse(admin.text), { token: 'controller-token' });
        assert.deepEqual(logins(t.seen), [{ method: 'POST', url: '/auth/login', body: password(BUILTIN) }]);
    } finally {
        t.close();
    }
});

test('look-alike sign-in paths are refused before the controller', async () => {
    const t = await setup();
    try {
        for (const path of ['/auth/login/', '//auth/login', '/auth/%6Cogin', '/AUTH/LOGIN', '/auth/login/.', 'http://evil/auth/login/']) {
            const res = await t.send('POST', path, password(BUILTIN));
            assert.notEqual(res.status, 200, path);
        }
        assert.deepEqual(logins(t.seen), []);
    } finally {
        t.close();
    }
});

test("an admin's action reaches the controller without its query", async () => {
    const t = await setup();
    try {
        assert.equal((await t.send('POST', '/survival/reset?x', '{}')).status, 200);
        assert.deepEqual(t.seen.map((r) => r.url), ['/survival/reset']);
        assert.equal((await t.send('POST', '/survival/register', '{}')).status, 403);
        assert.equal((await t.send('GET', '/survival/results.csv?x=1')).status, 200);
        assert.deepEqual(t.seen.map((r) => r.url), ['/survival/reset', '/survival/results.csv?x=1']);
    } finally {
        t.close();
    }
});

test('after ten wrong passwords in a minute, sign-in pauses, even for the right one', async () => {
    let clock = 1_000_000;
    const t = await setup({ now: () => clock });
    try {
        for (let i = 0; i < 10; i++) assert.equal((await t.send('POST', '/auth/login', password(`guess${i}`))).status, 401);
        assert.equal((await t.send('POST', '/auth/login', password(SECRET))).status, 429);
        assert.deepEqual(logins(t.seen), []);
        clock += 61_000;
        assert.equal((await t.send('POST', '/auth/login', password(SECRET))).status, 200);
    } finally {
        t.close();
    }
});

test('only so many dashboards follow the event stream at once', async () => {
    const t = await setup({ limits: { streams: 2 } });
    try {
        const [a, b] = [await t.stream(), await t.stream()];
        assert.equal(a.statusCode, 200);
        assert.equal(b.statusCode, 200);
        const c = await t.stream();
        assert.equal(c.statusCode, 503);
        c.resume();
        a.destroy(); // a dashboard closes: its seat frees up
        await sleep(100);
        const d = await t.stream();
        assert.equal(d.statusCode, 200);
        b.destroy();
        d.destroy();
    } finally {
        t.close();
    }
});

test('a dashboard is disconnected after its time, so its browser reconnects', async () => {
    const t = await setup({ limits: { streamMs: 200 } });
    try {
        const res = await t.stream();
        assert.equal(res.statusCode, 200);
        const ended = new Promise((resolve) => res.on('end', resolve));
        res.resume();
        await Promise.race([ended, sleep(2000).then(() => assert.fail('the stream never ended'))]);
    } finally {
        t.close();
    }
});

test("the bot's own state is served by the port itself", async () => {
    const t = await setup();
    try {
        const res = await t.send('GET', '/bot/state');
        assert.deepEqual(JSON.parse(res.text), { bot: 'survivor' });
        assert.deepEqual(t.seen, []);
    } finally {
        t.close();
    }
});
