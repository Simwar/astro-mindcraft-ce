// Runs Mindcraft in step with a survival controller's episodes (arena-controller in survival mode).
//
// The controller resets the world after every episode. This starts Mindcraft fresh when an episode is
// ready (new process: no memory of the last one, the goal from scratch) and stops it when the episode
// ends, so the bot never connects while the server restarts. Before each start it registers the bot's
// name and build, which the controller records with the result.
//
// Used by astro/start.sh when ARENA_CONTROLLER_URL is set; otherwise Mindcraft runs on its own.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import http from 'node:http';
import { gameFeed } from './game-feed.js';
import { forwardPath, loginBody } from './proxy-rules.js';

const controller = (process.env.ARENA_CONTROLLER_URL || '').replace(/\/+$/, '');
const bot = {
    name: process.env.BOT_NAME || 'survivor',
    build: process.env.ASTRO_AGENT_BUILD || 'dev',
    model: process.env.BOT_MODEL || null,
};
const POLL_MS = 5000;
// The controller's own admin password, for calls inside the deployment. Astropods can't give the controller a
// secret (a knowledge container gets only an input's default), so it keeps its built-in one; set
// CONTROLLER_PASSWORD only for a controller run elsewhere with its own ADMIN_PASSWORD.
const CONTROLLER_PASSWORD = process.env.CONTROLLER_PASSWORD || 'astrorules';
// The password an admin signs in with from outside, through the timer port (the factory's TIMER_ADMIN_PASSWORD).
// Without it, nobody signs in from outside.
const ADMIN_SECRET = process.env.CONTROLLER_ADMIN_PASSWORD || '';
// The controller's dashboard and API, served on this port (an exposed agent port): the controller itself
// is inside the deployment, out of reach of browsers and of the factory. GET /bot/state on the same port
// is the bot's live state (astro/game-feed.js). The port forwards only reads and an admin's actions
// (astro/proxy-rules.js).
const PROXY_PORT = Number(process.env.TIMER_PROXY_PORT || 0);
const STOP_GRACE_MS = 15000;

let child = null;
let stopping = false;
// Set on SIGTERM: a pod being replaced must not start another bot while its old one exits, or two bots
// with the same name log in at once.
let shuttingDown = false;
const game = gameFeed(bot.name);

const log = (msg) => console.log(`[supervisor] ${msg}`);

async function call(path, body) {
    const res = await fetch(`${controller}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
}

function startBot(episodeId) {
    log(`episode ${episodeId}: starting ${bot.name} (build ${bot.build})`);
    game.reset();
    // Its own process group, so stopping it also stops the bot process Mindcraft spawns. The bot process
    // writes to the same pipes, so its "Stopping auto-prompting" line reaches watchForGiveUp.
    child = spawn(process.execPath, ['main.js'], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env, detached: true });
    child.stdout.pipe(process.stdout);
    child.stderr.pipe(process.stderr);
    for (const stream of [child.stdout, child.stderr]) {
        createInterface({ input: stream }).on('line', (line) => {
            watchForGiveUp(line);
            game.line(line);
        });
    }
    child.on('exit', (code, signal) => {
        log(`Mindcraft exited (code ${code}, signal ${signal})`);
        child = null;
    });
}

// Mindcraft's self-prompter gives up its goal after prompts with no tool call (model errors, for one);
// the bot then acts on reflexes only. The controller records when, with the episode's result.
function isGiveUp(line) {
    return /Stopping auto-prompting/.test(line);
}

function watchForGiveUp(line) {
    if (!isGiveUp(line)) return;
    log('the bot\'s AI gave up its goal; reporting it');
    call('/survival/ai-stopped', { name: bot.name, reason: line.trim() })
        .catch((e) => log(`could not report the stopped AI: ${e.message}`));
}

function stopBot(reason) {
    if (!child || stopping) return;
    stopping = true;
    const group = -child.pid;
    log(`stopping Mindcraft: ${reason}`);
    try { process.kill(group, 'SIGINT'); } catch (_) {}
    const proc = child;
    const timer = setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) {
            log('Mindcraft did not stop in time; killing it');
            try { process.kill(group, 'SIGKILL'); } catch (_) {}
        }
    }, STOP_GRACE_MS);
    proc.once('exit', () => { clearTimeout(timer); stopping = false; });
}

async function tick() {
    let state;
    try {
        state = await call('/survival/state');
    } catch (e) {
        // Controller unreachable: leave the bot as it is. The controller times out an absent bot itself.
        log(`controller unreachable: ${e.message}`);
        return;
    }
    if (shuttingDown) return;
    if (state.playing && !child && !stopping) {
        try {
            await call('/survival/register', bot);
        } catch (e) {
            log(`registration failed: ${e.message}`);
            return;
        }
        startBot(state.episodeId);
    } else if (!state.playing && child) {
        stopBot(`controller is ${state.state}`);
    }
}

for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
        shuttingDown = true;
        stopBot(`supervisor got ${sig}`);
        setTimeout(() => process.exit(0), child ? STOP_GRACE_MS + 1000 : 0);
    });
}

function startProxy() {
    const target = new URL(controller);
    http.createServer((req, res) => {
        // The bot's own live state, for the factory. Everything else is the controller's.
        if (req.method === 'GET' && req.url === '/bot/state') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ bot: bot.name, build: bot.build, playing: !!child, ...game.snapshot() }));
            return;
        }
        const path = forwardPath(req.method, req.url);
        if (path === null) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: "Only reads and an admin's actions are open from outside the deployment." }));
            req.resume();
            return;
        }
        if (path === '/auth/login') {
            signIn(req, res, target);
            return;
        }
        const upstream = http.request({
            host: target.hostname,
            port: target.port || 80,
            method: req.method,
            path,
            headers: { ...req.headers, host: target.host },
        }, (up) => {
            res.writeHead(up.statusCode || 502, up.headers);
            up.pipe(res);
        });
        upstream.on('error', (e) => {
            if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end(`The survival controller is unreachable: ${e.message}`);
        });
        res.on('close', () => upstream.destroy()); // client gone: also ends a dashboard's event stream
        req.pipe(upstream);
    }).listen(PROXY_PORT, '0.0.0.0', () => log(`serving the controller's dashboard and API on :${PROXY_PORT}${ADMIN_SECRET ? '' : ' (admin sign-in off: no CONTROLLER_ADMIN_PASSWORD)'}`));
}

// An admin's sign-in from outside: checked against the deployment's secret, then passed to the controller
// with the controller's own password. The controller answers with the token the admin's actions carry.
function signIn(req, res, target) {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
        size += c.length;
        if (size > 4096) req.destroy();
        else chunks.push(c);
    });
    req.on('end', () => {
        const body = loginBody(Buffer.concat(chunks).toString('utf8'), ADMIN_SECRET, CONTROLLER_PASSWORD);
        if (body === null) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid password' }));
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

if (PROXY_PORT) startProxy();
// A new build, or any restart, must not inherit an episode in progress: the controller credits an episode to
// the build that started it, and the bot was away while it restarted. So a supervisor that comes up during
// a running episode asks for a new one. Aborted episodes are left out of the stats.
async function startClean() {
    try {
        const state = await call('/survival/state');
        if (state.state !== 'running') return;
        const { token } = await call('/auth/login', { password: CONTROLLER_PASSWORD });
        const res = await fetch(`${controller}/survival/reset`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            // Recorded with the aborted episode (controllers before this ignore it).
            body: JSON.stringify({ reason: `new build ${bot.build} deployed` }),
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error(`/survival/reset: HTTP ${res.status}`);
        log(`episode ${state.episodeId} was running when this supervisor started (build ${bot.build}): asked for a new one`);
    } catch (e) {
        log(`could not start a clean episode, joining the running one: ${e.message}`);
    }
}

log(`following ${controller} as ${bot.name}`);
await startClean();
await tick();
setInterval(() => tick().catch((e) => log(`tick failed: ${e.message}`)), POLL_MS);
