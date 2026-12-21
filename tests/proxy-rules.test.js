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

test("an admin's sign-in and actions are forwarded without a query", () => {
    // The supervisor picks out the sign-in by this path: /auth/login?x=1 must still read as the sign-in.
    assert.equal(forwardPath('POST', '/auth/login?x=1'), '/auth/login');
    assert.equal(forwardPath('POST', '/survival/reset?x'), '/survival/reset');
    assert.equal(forwardPath('POST', 'http://evil/auth/login?x=1'), '/auth/login');
});

test('look-alike paths and other methods stay out', () => {
    assert.equal(forwardPath('POST', '/auth/login/'), null);
    assert.equal(forwardPath('POST', '//auth/login'), null);
    assert.equal(forwardPath('POST', '/auth/%6Cogin'), null);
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

test('a sign-in from outside needs the deployment secret, and reaches the controller with its own password', async () => {
    const { loginBody } = await import('../astro/proxy-rules.js');
    assert.equal(loginBody('{"password":"s3cret"}', 's3cret', 'builtin'), '{"password":"builtin"}');
    assert.equal(loginBody('{"password":"builtin"}', 's3cret', 'builtin'), null); // the controller's own password doesn't work from outside
    assert.equal(loginBody('{"password":"s3cre"}', 's3cret', 'builtin'), null);
    assert.equal(loginBody('{"password":["s3cret"]}', 's3cret', 'builtin'), null);
    assert.equal(loginBody('not json', 's3cret', 'builtin'), null);
    assert.equal(loginBody('{"password":""}', '', 'builtin'), null); // no secret set: nobody signs in from outside
});
