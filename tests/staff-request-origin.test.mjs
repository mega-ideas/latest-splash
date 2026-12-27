import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

import { NextRequest } from 'next/server.js';

// proxy.ts imports 'next/server', which plain Node resolves only with its extension.
registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context);
  },
});

const { proxy } = await import('../proxy.ts');

/** Another site cannot make a signed-in staff member's browser take a staff action. */

const send = (path, method, headers = {}) =>
  proxy(new NextRequest(`https://admin.example.test${path}`, { method, headers: { host: 'admin.example.test', ...headers } }));

test('a staff action from another site is refused', async () => {
  const refused = send('/api/admin/company-check/c1', 'POST', { origin: 'https://evil.example' });
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).code, 'invalid_request_origin');
  assert.equal(send('/api/admin/limits/l1', 'PATCH', { referer: 'https://evil.example/x' }).status, 403);
  assert.equal(send('/api/admin/limits/l1', 'DELETE', { 'sec-fetch-site': 'cross-site' }).status, 403);
});

test('our own pages, and reading, go through', () => {
  assert.equal(send('/api/admin/company-check/c1', 'POST', { origin: 'https://admin.example.test' }).status, 200);
  assert.equal(send('/api/admin/company-check', 'GET', { origin: 'https://evil.example' }).status, 200);
  assert.equal(send('/api/health', 'GET').status, 200);
});
