// The browser view's port is public, and every page it serves gets a world view inside the bot's process.
// Our patch to prismarine-viewer's lib/mineflayer.js keeps pages from crashing or swamping the bot: it ignores
// their clicks, caps how many watch at once, and drops a page that stops taking what it is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { Vec3 } from 'vec3';

const require = createRequire(import.meta.url);
// lib/mineflayer.js loads the whole viewer for WorldView; the rest of it needs the native canvas module.
const viewerIndex = require.resolve('prismarine-viewer/viewer');
require.cache[viewerIndex] ??= { id: viewerIndex, filename: viewerIndex, loaded: true, exports: { WorldView: require('prismarine-viewer/viewer/lib/worldView').WorldView } };
const mineflayerViewer = require('prismarine-viewer/lib/mineflayer');
const { io } = require('socket.io-client');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const within = (promise, what, ms = 2000) => Promise.race([
    promise,
    sleep(ms).then(() => { throw new Error(`timed out waiting: ${what}`); }),
]);

function fakeBot() {
    const bot = new EventEmitter();
    const raycasts = [];
    Object.assign(bot, {
        version: '1.21.4',
        username: 'survivor',
        entity: { position: new Vec3(0, 64, 0), yaw: 0, pitch: 0 },
        world: { getColumnAt: () => Promise.resolve(null), raycast: (...args) => { raycasts.push(args); return null; } },
        heldItem: null,
        inventory: Object.assign(new EventEmitter(), { slots: [] }),
    });
    return { bot, raycasts };
}

function serve(bot, env = {}) {
    const saved = {};
    for (const [key, value] of Object.entries(env)) {
        saved[key] = process.env[key];
        process.env[key] = value;
    }
    const port = 40000 + Math.floor(Math.random() * 1000);
    try {
        mineflayerViewer(bot, { port });
    } finally {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
    return port;
}

const page = (port) => io(`http://localhost:${port}`, { path: '/socket.io', transports: ['websocket'], reconnection: false });
const connected = (socket) => new Promise((resolve, reject) => {
    socket.once('version', resolve);
    socket.once('connect_error', reject);
});

test("a page's clicks never reach the bot's process", async () => {
    const { bot, raycasts } = fakeBot();
    const port = serve(bot);
    const rejections = [];
    const onRejection = (reason) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    const socket = page(port);
    try {
        await connected(socket);
        socket.emit('mouseClick', null); // no origin: WorldView's handler throws, out of an async function
        socket.emit('mouseClick', { origin: { x: 0, y: 64, z: 0 }, direction: { x: 1e300, y: 0, z: 0 }, button: 0 });
        await sleep(200);
        assert.deepEqual(rejections, [], 'a click with no origin is an unhandled rejection, which ends the process');
        assert.equal(raycasts.length, 0, 'clicks are not raycast');
        assert.ok(socket.connected);
    } finally {
        process.off('unhandledRejection', onRejection);
        socket.close();
        bot.viewer.close();
    }
});

test('only so many pages watch at once; the next is told the view is full', async () => {
    const { bot } = fakeBot();
    const port = serve(bot, { VIEWER_MAX_CONNECTIONS: '2' });
    const pages = [page(port), page(port)];
    try {
        await within(Promise.all(pages.map(connected)), 'two pages connect');
        const extra = page(port);
        pages.push(extra);
        const full = new Promise((resolve) => extra.once('full', resolve));
        const gone = new Promise((resolve) => extra.once('disconnect', resolve));
        await within(full, 'the extra page is told the view is full');
        assert.equal(await within(gone, 'the extra page is disconnected'), 'io server disconnect', 'turned away, and not reconnecting by itself');
        assert.equal(bot.listenerCount('move'), 2, 'no world view was made for it');

        pages[0].close(); // a seat frees up
        await sleep(200);
        const late = page(port);
        pages.push(late);
        await within(connected(late), 'a page connects once a seat is free');
        assert.equal(bot.listenerCount('move'), 2);
    } finally {
        for (const p of pages) p.close();
        bot.viewer.close();
    }
});

// A page that answers pings but never collects what it is sent: socket.io queues it all in the bot's memory.
async function stalledPage(port) {
    const base = `http://localhost:${port}/socket.io/?EIO=4&transport=polling`;
    const open = await (await fetch(base)).text();
    const { sid } = JSON.parse(open.slice(1));
    await fetch(`${base}&sid=${sid}`, { method: 'POST', body: '40' });
}

test('a page that stops taking what it is sent is dropped, and a page that keeps up stays', async () => {
    const { bot } = fakeBot();
    const port = serve(bot, { VIEWER_MAX_QUEUED_MB: '0.1' });
    const healthy = page(port);
    try {
        await connected(healthy);
        await stalledPage(port);
        await sleep(100);
        assert.equal(bot.listenerCount('move'), 2, 'both pages watch');
        const points = Array.from({ length: 10000 }, (_, i) => ({ x: i, y: 64, z: i })); // about 300 KB queued
        bot.viewer.drawPoints('path', points);
        await sleep(5600); // the check runs every 5 seconds
        assert.equal(bot.listenerCount('move'), 1, 'the stalled page was dropped');
        assert.ok(healthy.connected, 'the page that keeps up still watches');
    } finally {
        healthy.close();
        bot.viewer.close();
    }
});
