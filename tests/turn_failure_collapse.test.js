import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { TaskAgent } from '../src/agent/agents/task.js';
import { setSettings } from '../src/agent/settings.js';

// Each turn the model may return is [text, calls]; a call is {id, name, arguments}.
const call = (name, args = {}) => ({ id: `${name}-${Math.random().toString(36).slice(2)}`, name, arguments: args });
const turn = (...calls) => ['', calls];
const done = () => ['{"work_done":true}', []];

// A minimal agent that drives TaskAgent.runLoop with scripted model turns. Model-facing history is
// the array passed to runLoop; persistent history is captured separately.
function setup(turns) {
    setSettings({ agent_max_steps: 20, agent_max_tool_calls: 80, max_tool_calls_per_response: 12, tool_narration: 'none' });
    let i = 0;
    const persistent = [];
    const said = [];
    const agent = {
        name: 'TestBot',
        bot: Object.assign(new EventEmitter(), { inventory: { items: () => [] } }),
        blocked_actions: [],
        self_prompter: { handleUserPromptedCmd: () => {} },
        history: { add: (role, content) => { persistent.push({ role, content }); return Promise.resolve(); }, save: () => Promise.resolve() },
        routeResponse: (source, text) => { said.push(text); return Promise.resolve(); },
        prompter: {
            profile: { tool_narration: 'none', use_rp_agent: false },
            chat_model: 'test-model', task_model: 'test-model',
            requestTools: () => Promise.resolve(turns[i++] || done()),
        },
    };
    return { agent, persistent, said };
}

const toolContents = history => history.filter(m => m.role === 'tool').map(m => m.content);
const STALL_NOTE = 'SYSTEM: 8 actions in a row made no progress. Send one brief status line to the player and stop this turn; pick a different approach next turn.';

test('a failure that repeats the same tool, type and class is collapsed to one line', async t => {
    const { agent } = setup([turn(call('phantom', { type: 'iron' })), turn(call('phantom', { type: 'iron' }))]);
    const runner = new TaskAgent(agent);
    t.after(() => runner.cancelTask());
    const history = [];
    await runner.runLoop(history, 'Mine iron', false);
    const results = toolContents(history);
    assert.equal(results.length, 2);
    assert.match(results[0], /not granted/); // full text kept on first occurrence
    assert.equal(results[1], '[failed again: Tool phantom is not granted; use requestTools]');
});

test('eight consecutive failures with no success end the turn with a status line and a guardrail note', async t => {
    const calls = Array.from({ length: 8 }, () => call('phantom', { type: 'iron' }));
    const { agent, persistent } = setup([turn(...calls)]);
    const runner = new TaskAgent(agent);
    t.after(() => runner.cancelTask());
    const history = [];
    const result = await runner.runLoop(history, 'Mine iron', false);
    assert.equal(result.work_done, false);
    assert.equal(result.blocked, true);
    assert.match(result.chat_response, /not making progress/);
    assert.ok(persistent.some(m => m.content === STALL_NOTE), 'guardrail note is recorded');
    // First failure full, the next seven collapsed.
    const results = toolContents(history);
    assert.equal(results.filter(c => c.startsWith('[failed again:')).length, 7);
});

test('a success between failures resets the counter so a long task is not cut off', async t => {
    const fails = Array.from({ length: 7 }, () => call('phantom', { type: 'iron' }));
    const { agent, persistent } = setup([turn(...fails, call('requestTools', { names: [] }), call('phantom', { type: 'iron' })), done()]);
    const runner = new TaskAgent(agent);
    t.after(() => runner.cancelTask());
    const history = [];
    const result = await runner.runLoop(history, 'Mine iron', false);
    assert.equal(result.work_done, true);
    assert.ok(!persistent.some(m => m.content === STALL_NOTE), 'no guardrail note when a success resets the run');
});
