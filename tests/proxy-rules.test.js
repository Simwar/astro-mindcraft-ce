import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forwardPath } from '../astro/proxy-rules.js';

test('reads go through, with their query', () => {
    assert.equal(forwardPath('GET', '/'), '/');
    assert.equal(forwardPath('GET', '/survival/state'), '/survival/state');
    assert.equal(forwardPath('GET', '/survival/results.csv?x=1'), '/survival/results.csv?x=1');
    assert.equal(forwardPath('HEAD', '/events'), '/events');
});

test("an admin's sign-in and actions go through", () => {
    assert.equal(forwardPath('POST', '/auth/login'), '/auth/login');
    assert.equal(forwardPath('POST', '/survival/reset'), '/survival/reset');
    assert.equal(forwardPath('POST', '/survival/results/clear'), '/survival/results/clear');
});

test("the bot's own calls stay inside the deployment", () => {
    assert.equal(forwardPath('POST', '/survival/register'), null);
    assert.equal(forwardPath('POST', '/arena/register'), null);
    assert.equal(forwardPath('POST', '/survival/ai-stopped'), null);
});

test('look-alike paths and other methods stay out', () => {
    assert.equal(forwardPath('POST', '/survival/register/'), null);
    assert.equal(forwardPath('POST', '/SURVIVAL/AI-STOPPED'), null);
    assert.equal(forwardPath('POST', '/survival/reset/'), null);
    assert.equal(forwardPath('POST', '/Survival/Reset'), null);
    assert.equal(forwardPath('PUT', '/survival/reset'), null);
    assert.equal(forwardPath('DELETE', '/survival/results'), null);
    assert.equal(forwardPath('OPTIONS', '/auth/login'), null);
});

test('dot segments are resolved before the check, and the resolved path is what gets forwarded', () => {
    assert.equal(forwardPath('POST', '/survival/x/../reset'), '/survival/reset');
    assert.equal(forwardPath('POST', '/survival/reset/../register'), null);
});
