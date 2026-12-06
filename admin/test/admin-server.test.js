'use strict';

const assert = require('node:assert/strict');
const { afterEach, beforeEach, test } = require('node:test');
const { createAdminServer } = require('../server');

let server;
let baseUrl;

beforeEach(async () => {
    server = createAdminServer({
        apiOrigin: 'http://127.0.0.1:3000',
        mainAppUrl: 'http://127.0.0.1:3000'
    });
    server.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('serves standalone admin pages, config, assets, and health check with security headers', async () => {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok', app: 'kitui-farm-admin' });
    assert.equal(health.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');

    const root = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(root.status, 302);
    assert.equal(root.headers.get('location'), '/index.html');

    for (const page of ['/index.html', '/signin.html', '/register.html', '/profile.html', '/chat.html', '/admin-api.js']) {
        const res = await fetch(`${baseUrl}${page}`);
        assert.equal(res.status, 200, `Expected 200 for ${page}`);
        assert.equal(res.headers.get('cache-control'), 'no-store, private');
    }

    const configRes = await fetch(`${baseUrl}/config.js`);
    assert.equal(configRes.status, 200);
    const configText = await configRes.text();
    assert.match(configText, /http:\/\/127\.0\.0\.1:3000/);

    const missing = await fetch(`${baseUrl}/login.html`);
    assert.equal(missing.status, 404);

    const postBlocked = await fetch(`${baseUrl}/index.html`, { method: 'POST' });
    assert.equal(postBlocked.status, 405);
});
