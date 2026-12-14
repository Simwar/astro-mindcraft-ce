// Runs Mindcraft in step with a survival controller's episodes (arena-controller in survival mode).
//
// The controller resets the world after every episode. This starts Mindcraft fresh when an episode is
// ready (new process: no memory of the last one, the goal from scratch) and stops it when the episode
// ends, so the bot never connects while the server restarts. Before each start it registers the bot's
// name and build, which the controller records with the result.
//
// Used by astro/start.sh when ARENA_CONTROLLER_URL is set; otherwise Mindcraft runs on its own.
import { spawn } from 'node:child_process';

const controller = (process.env.ARENA_CONTROLLER_URL || '').replace(/\/+$/, '');
const bot = {
    name: process.env.BOT_NAME || 'survivor',
    build: process.env.ASTRO_AGENT_BUILD || 'dev',
    model: process.env.BOT_MODEL || null,
};
const POLL_MS = 5000;
const STOP_GRACE_MS = 15000;

let child = null;
let stopping = false;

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
    // Its own process group, so stopping it also stops the bot process Mindcraft spawns.
    child = spawn(process.execPath, ['main.js'], { stdio: 'inherit', env: process.env, detached: true });
    child.on('exit', (code, signal) => {
        log(`Mindcraft exited (code ${code}, signal ${signal})`);
        child = null;
    });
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
        stopBot(`supervisor got ${sig}`);
        setTimeout(() => process.exit(0), child ? STOP_GRACE_MS + 1000 : 0);
    });
}

log(`following ${controller} as ${bot.name}`);
await tick();
setInterval(() => tick().catch((e) => log(`tick failed: ${e.message}`)), POLL_MS);
