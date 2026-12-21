// A promise that fails with nobody waiting on it must not end the agent's process (and the bot with it):
// src/process/init_agent.js logs it and carries on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';

test('a stray rejected promise is logged, and the agent process keeps running', async () => {
    // A MindServer that lets the agent connect and then keeps it waiting for its settings.
    const server = http.createServer();
    const io = new Server(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const preload = 'data:text/javascript,' + encodeURIComponent(
        "setTimeout(() => Promise.reject(new Error('stray failure')), 300);" +
        "setTimeout(() => { console.log('STILL RUNNING'); process.exit(0); }, 1200);");
    const child = spawn(process.execPath, ['--import', preload, fileURLToPath(new URL('../src/process/init_agent.js', import.meta.url)), '-n', 'tester', '-p', String(port)], {
        env: { ...process.env, MINDCRAFT_AGENT_TOKEN: 'test-token', NODE_OPTIONS: '' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (c) => { output += c; });
    child.stderr.on('data', (c) => { output += c; });
    try {
        const code = await new Promise((resolve) => child.on('exit', resolve));
        assert.match(output, /Unhandled promise rejection \(the agent keeps running\)[\s\S]*stray failure/);
        assert.match(output, /STILL RUNNING/);
        assert.equal(code, 0, output);
    } finally {
        child.kill();
        io.close();
        server.close();
    }
});
