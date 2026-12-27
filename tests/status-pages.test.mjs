import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('an unknown address and a crash each get our own page, with a way on', () => {
  const missing = read('app/not-found.tsx');
  assert.match(missing, /href="\/dashboard"/);
  assert.match(missing, /href="\/"/);
  const crash = read('app/global-error.tsx');
  assert.match(crash, /<html/);
  for (const page of [crash, read('app/error.tsx')]) {
    assert.match(page, /^['"]use client['"]/);
    assert.match(page, /retry\(\)/);
    assert.match(page, /jd-status-card/, 'the same look as the other pages of this kind');
    assert.match(page, /Check History before you send a payment again/, 'a failed page never says that nothing was sent');
    const shown = page.slice(page.indexOf('return ('));
    assert.doesNotMatch(shown, /error\.(message|stack)/, 'the error itself is not shown');
  }
});

test('the site has an icon, an apple icon and a manifest made from the logo', () => {
  for (const f of ['app/icon.png', 'app/favicon.ico', 'app/apple-icon.png', 'app/manifest.ts']) {
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  }
  assert.match(read('app/manifest.ts'), /Splashz/);
});

test('an ended session asks to sign in again, and the sign-in box says how long it really lasts', () => {
  const ui = read('components/transfer/ui.tsx');
  assert.match(ui, /SignedOutState/);
  assert.match(ui, /Please sign in again/);
  const login = read('app/login/page.tsx');
  assert.doesNotMatch(login, /Trust this device/);
  assert.match(login, /15 idle minutes/);
});

test('no sign-in, reset or membership log carries an email address', () => {
  for (const f of [
    'app/api/auth/reset-password/route.ts',
    'app/api/auth/verify-email/route.ts',
    'app/api/auth/verify-email/resend/route.ts',
    'app/api/admin/memberships/route.ts',
    'app/api/admin/contracts/route.ts',
  ]) {
    const calls = [...read(f).matchAll(/console\.\w+\(([\s\S]*?)\);/g)].map((m) => m[1]);
    for (const call of calls) assert.doesNotMatch(call, /email:|\.email\b|, error\)?$/, `${f}: ${call}`);
  }
});

test('the business profile form asks for the registered address and sends it in parts', () => {
  const stepper = read('components/onboarding/SetupStepper.tsx');
  assert.match(stepper, /Registered address/);
  assert.match(stepper, /hasAddress \? \{ \.\.\.profile, address \}/);
});
