// The browser view shows what the bot holds and wears: the viewer's server sends it (our patch to
// prismarine-viewer's lib/mineflayer.js), astro/viewer-equipment.cjs draws it, and astro/patch-viewer.cjs wires
// the add-on into the minified client at image build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { Vec3 } from 'vec3';

const require = createRequire(import.meta.url);
const { armorTexture, itemTexture, cubeGeometry } = require('../astro/viewer-equipment.cjs');
const { edits, patchViewer, chase, HOLD_MS } = require('../astro/patch-viewer.cjs');
const PUBLIC = path.dirname(require.resolve('prismarine-viewer/public/index.html'));

test('armor wears its material texture, only in the slot it fits', () => {
    assert.deepEqual(armorTexture('iron_helmet', 'head'), { url: 'textures/1.16.4/models/armor/iron_layer_1.png' });
    assert.deepEqual(armorTexture('golden_leggings', 'legs'), { url: 'textures/1.16.4/models/armor/gold_layer_2.png' });
    assert.deepEqual(armorTexture('leather_boots', 'feet'), {
        url: 'textures/1.16.4/models/armor/leather_layer_1.png',
        tint: 0xa06540,
        overlay: 'textures/1.16.4/models/armor/leather_layer_1_overlay.png',
    });
    assert.equal(armorTexture('iron_helmet', 'chest'), null, 'a helmet is never drawn as a chestplate');
    assert.equal(armorTexture('elytra', 'chest'), null);
    assert.equal(armorTexture('carved_pumpkin', 'head'), null);
    assert.equal(armorTexture(null, 'head'), null);
    assert.ok(armorTexture('turtle_helmet', 'head').url.endsWith('turtle_layer_1.png'));
});

test('every armor texture and every item picture the add-on asks for ships with the viewer', () => {
    const exists = (url) => fs.existsSync(path.join(PUBLIC, url));
    for (const material of ['leather', 'chainmail', 'iron', 'golden', 'diamond', 'netherite']) {
        for (const [piece, slot] of [['helmet', 'head'], ['chestplate', 'chest'], ['leggings', 'legs'], ['boots', 'feet']]) {
            const armor = armorTexture(`${material}_${piece}`, slot);
            assert.ok(exists(armor.url), armor.url);
            if (armor.overlay) assert.ok(exists(armor.overlay), armor.overlay);
        }
    }
    const list = require('prismarine-viewer/public/textures/1.16.4/items_textures.json');
    const table = Object.fromEntries(list.filter((e) => e.texture).map((e) => [e.name, e.texture]));
    for (const name of Object.keys(table)) assert.ok(exists(itemTexture(name, table).url), name);
});

test('tools are flat pictures, blocks are cubes, and unknown items fall back to items/<name>.png', () => {
    const table = { iron_pickaxe: 'minecraft:items/iron_pickaxe', cobblestone: 'minecraft:block/cobblestone', torch: 'minecraft:block/torch' };
    assert.deepEqual(itemTexture('iron_pickaxe', table), { url: 'textures/1.16.4/items/iron_pickaxe.png', block: false });
    assert.deepEqual(itemTexture('cobblestone', table), { url: 'textures/1.16.4/blocks/cobblestone.png', block: true });
    assert.deepEqual(itemTexture('torch', table), { url: 'textures/1.16.4/blocks/torch.png', block: false });
    assert.deepEqual(itemTexture('mace', table), { url: 'textures/1.16.4/items/mace.png', block: false });
    assert.deepEqual(itemTexture('iron_pickaxe', null), { url: 'textures/1.16.4/items/iron_pickaxe.png', block: false });
});

test('armor boxes are the body boxes made bigger, and a mirrored box flips its picture', () => {
    const box = { origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] };
    const plain = cubeGeometry([box], 64, 32);
    assert.equal(plain.positions.length / 3, 24, 'six faces of four corners');
    assert.equal(plain.indices.length, 36);
    const xs = (g) => g.positions.filter((_, i) => i % 3 === 0);
    assert.deepEqual([Math.min(...xs(plain)), Math.max(...xs(plain))], [-4, 4]);
    const inflated = cubeGeometry([{ ...box, inflate: 1 }], 64, 32);
    assert.deepEqual([Math.min(...xs(inflated)), Math.max(...xs(inflated))], [-5, 5]);
    const mirrored = cubeGeometry([{ ...box, mirror: true }], 64, 32);
    const us = (g, face) => g.uvs.filter((_, i) => i % 2 === 0).slice(face * 4, face * 4 + 4);
    // Face 4 is north: the same picture, flipped left to right.
    assert.deepEqual(us(mirrored, 4), us(plain, 4).map((u) => Math.min(...us(plain, 4)) + Math.max(...us(plain, 4)) - u));
});

test('the image build wires the add-on into the minified client, once', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-public-'));
    fs.copyFileSync(path.join(PUBLIC, 'index.js'), path.join(dir, 'index.js'));
    fs.copyFileSync(path.join(PUBLIC, 'index.html'), path.join(dir, 'index.html'));
    fs.mkdirSync(path.join(dir, 'textures', '1.16.4', 'entity'), { recursive: true });
    try {
        patchViewer(dir);
        patchViewer(dir); // a second run finds everything already there
        const js = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
        const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
        for (const edit of edits) {
            const src = edit.file === 'index.html' ? html : js;
            assert.equal(src.split(edit.patched).length, 2, edit.what);
        }
        assert.ok(html.indexOf('astro-equipment.js') < html.indexOf('src="index.js"'), 'the add-on loads before the client');
        assert.doesNotThrow(() => new vm.Script(js), 'the patched client still parses');
        assert.equal(fs.readFileSync(path.join(dir, 'astro-equipment.js'), 'utf8'), fs.readFileSync(new URL('../astro/viewer-equipment.cjs', import.meta.url), 'utf8'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('the viewer server sends what the bot holds and wears, and again only when it changes', async () => {
    // lib/mineflayer.js loads the whole viewer for WorldView; the rest of it needs the native canvas module.
    const viewerIndex = require.resolve('prismarine-viewer/viewer');
    require.cache[viewerIndex] ??= { id: viewerIndex, filename: viewerIndex, loaded: true, exports: { WorldView: require('prismarine-viewer/viewer/lib/worldView').WorldView } };
    const mineflayerViewer = require('prismarine-viewer/lib/mineflayer');
    const { io } = require('socket.io-client');

    const bot = new EventEmitter();
    Object.assign(bot, {
        version: '1.21.4',
        username: 'survivor',
        entity: { position: new Vec3(0, 64, 0), yaw: 0, pitch: 0 },
        world: { getColumnAt: async () => null },
        heldItem: { name: 'iron_pickaxe' },
        inventory: Object.assign(new EventEmitter(), { slots: [] }),
    });
    bot.inventory.slots[5] = { name: 'iron_helmet' };
    const port = 39000 + Math.floor(Math.random() * 1000);
    mineflayerViewer(bot, { port });
    const socket = io(`http://localhost:${port}`, { path: '/socket.io', transports: ['websocket'] });
    const next = () => new Promise((resolve) => socket.once('equipment', resolve));
    try {
        assert.deepEqual(await next(), { hand: 'iron_pickaxe', head: 'iron_helmet', chest: null, legs: null, feet: null });

        let update = next();
        bot.inventory.slots[8] = { name: 'iron_boots' };
        bot.inventory.emit('updateSlot', 8);
        assert.equal((await update).feet, 'iron_boots');

        update = next();
        bot.inventory.emit('updateSlot', 20); // a pickup: nothing worn or held changed, so nothing is sent
        bot.heldItem = { name: 'bread' };
        bot.emit('heldItemChanged', bot.heldItem);
        assert.deepEqual(await update, { hand: 'bread', head: 'iron_helmet', chest: null, legs: null, feet: 'iron_boots' });
    } finally {
        socket.close();
        bot.viewer.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(bot.inventory.listenerCount('updateSlot'), 0, 'a closed page stops listening');
    assert.equal(bot.listenerCount('heldItemChanged'), 0);
});

test('a drag holds the chase camera at the viewer\'s angle, then it eases back behind the bot', () => {
    // The chase statement runs on each position update, with u the viewer, h the OrbitControls, t the bot's
    // position and r its yaw (astro/patch-viewer.cjs). These fakes keep only what it touches.
    const vec = (x, y, z) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } });
    const listeners = {};
    const h = { target: vec(0, 65, 0), update() {}, addEventListener: (type, fn) => { listeners[type] = fn; } };
    const u = { camera: { position: vec(7, 73, 0) } }; // beside the bot, which faces north: behind it is +z
    const update = new Function('u', 'h', 't', 'r', chase);
    const angle = () => Math.atan2(u.camera.position.x - h.target.x, u.camera.position.z - h.target.z);
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
        update(u, h, { x: 0, y: 64, z: 0 }, 0);
        assert.ok(Math.abs(angle() - (Math.PI / 2 - Math.PI / 12)) < 1e-9, 'no drag: a sixth of the way behind the bot');

        listeners.start();
        const held = angle();
        for (let i = 1; i <= 5; i++) update(u, h, { x: i, y: 64, z: 0 }, 0);
        assert.ok(Math.abs(angle() - held) < 1e-9, 'while dragging, the angle stays where the viewer put it');
        assert.deepEqual([h.target.x, h.target.y, h.target.z], [5, 65, 0], 'and the camera still follows the bot');
        assert.ok(Math.abs(Math.hypot(u.camera.position.x - 5, u.camera.position.z) - 7) < 1e-9, 'at the same distance');
        assert.equal(u.camera.position.y, 73, 'and the same height above it');

        listeners.end();
        now += HOLD_MS - 1;
        update(u, h, { x: 5, y: 64, z: 0 }, 0);
        assert.ok(Math.abs(angle() - held) < 1e-9, `still held until ${HOLD_MS} ms after the drag`);

        now += 2;
        update(u, h, { x: 5, y: 64, z: 0 }, 0);
        assert.ok(Math.abs(angle() - held * 5 / 6) < 1e-9, 'then it eases back behind the bot');
    } finally {
        Date.now = realNow;
    }
});
