// The Astropods bot's settings (astro/settings-json.js, run by astro/start.sh): an optional daily spend cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { UsageMeter } from '../src/models/usage.js';

const script = fileURLToPath(new URL('../astro/settings-json.js', import.meta.url));
const BASE = { MC_HOST: 'mc', MC_PORT: '25565', FAIR_PLAY: 'strict', GOAL: 'Survive.', PROFILE: '/tmp/p.json', BOT_VIEW: 'true', BOT_VIEW_CAMERA: 'third' };
const PRICES = '{"input_per_million":3,"output_per_million":15,"cached_input_per_million":0.3,"cache_write_per_million":3.75}';

function settings(env) {
    const { PATH, HOME } = process.env;
    const run = spawnSync(process.execPath, [script], { env: { PATH, HOME, ...BASE, ...env }, encoding: 'utf8' });
    return { code: run.status, json: run.status === 0 ? JSON.parse(run.stdout) : null, error: run.stderr };
}

test('without BOT_USD_PER_DAY, nothing changes: no budget, no prices', () => {
    const { code, json } = settings({});
    assert.equal(code, 0);
    assert.equal(json.usage_budget, undefined);
    assert.equal(json.model_pricing, undefined);
    assert.equal(json.host, 'mc');
    assert.equal(json.port, 25565);
    assert.equal(json.render_bot_view_camera, 'third');
});

test('a daily cap needs the model\'s prices, or the bot does not start', () => {
    const missing = settings({ BOT_USD_PER_DAY: '20' });
    assert.equal(missing.code, 1);
    assert.match(missing.error, /BOT_USD_PER_DAY needs BOT_MODEL_PRICING/);
    assert.equal(settings({ BOT_USD_PER_DAY: 'lots', BOT_MODEL_PRICING: PRICES }).code, 1);
    assert.equal(settings({ BOT_USD_PER_DAY: '0', BOT_MODEL_PRICING: PRICES }).code, 1);
    assert.equal(settings({ BOT_USD_PER_DAY: '20', BOT_MODEL_PRICING: '{"input_per_million":3}' }).code, 1);
});

test('with a cap and prices, model calls stop once the day\'s cost reaches it', async () => {
    const { code, json } = settings({ BOT_USD_PER_DAY: '5', BOT_MODEL_PRICING: PRICES });
    assert.equal(code, 0);
    assert.deepEqual(json.usage_budget, { usd_per_session: null, usd_per_day: 5, tokens_per_hour: null });

    // Each call: a million input tokens, $3 at these prices.
    let sent = 0;
    const model = { sendRequest: () => { sent++; return Promise.resolve({ usage: { input_tokens: 1_000_000, output_tokens: 0 } }); } };
    const meter = new UsageMeter(json.usage_budget);
    meter.instrument(model, json.model_pricing);
    await model.sendRequest();
    await model.sendRequest(); // $6 now: over the cap
    await assert.rejects(model.sendRequest(), (error) => error.code === 'budget_exhausted');
    assert.equal(sent, 2, 'the call over the cap never reaches the model');
});
