import test from 'node:test';
import assert from 'node:assert/strict';

import { ASK, ASK_MESSAGE_MAX, askCountries, askEmail, askErrors, parseAsk } from '../lib/landing/ask.ts';
import { createResendTransport } from '../lib/auth/email-transport.ts';

const good = { name: 'Aina Rahman', email: 'aina@example.com', company: 'Contoh Payments', country: 'PH', about: 'Bank or payout company', website: '', message: 'We pay out in pesos. Can we talk?' };

test('the subject says who is writing and what kind, so the inbox can sort it', () => {
  assert.equal(askEmail('partner', good).subject, '[Partner] Bank or payout company | Contoh Payments | Philippines');
  assert.ok(askEmail('builder', { ...good, about: ASK.builder.options[0] }).subject.startsWith('[Builder] '));
  assert.ok(askEmail('talk', { ...good, about: ASK.talk.options[0] }).subject.startsWith('[Question] '));
});

test('every kind has its own list, and each list ends with a way out', () => {
  for (const a of Object.values(ASK)) {
    assert.equal(new Set(a.options).size, a.options.length);
    assert.equal(a.options.at(-1), 'Something else');
  }
});

test('missing fields are named; the website is optional', () => {
  assert.deepEqual(askErrors(good), {});
  const none = { name: ' ', email: 'aina@', company: '', country: '', about: '', website: '', message: 'hi' };
  assert.deepEqual(Object.keys(askErrors(none)).sort(), ['about', 'company', 'country', 'email', 'message', 'name']);
});

test('a field cannot add a line of its own to the subject or the labels', () => {
  const m = askEmail('partner', { ...good, company: 'Contoh\r\nBcc: someone@example.com', name: 'A\nCountry: Nowhere' });
  assert.ok(!/[\r\n]/.test(m.subject));
  assert.equal(m.body.split('\n').filter((l) => l.startsWith('Country:')).length, 1);
  assert.ok(!m.body.split('\n').some((l) => l.startsWith('Bcc:')));
});

test('the message is cut at its limit, and every line stands apart in the sent copy', () => {
  const long = askEmail('partner', { ...good, message: 'x'.repeat(5000) });
  assert.equal(long.body.split('\n\n').at(-1).trim().length, ASK_MESSAGE_MAX);
  const m = askEmail('partner', { ...good, message: 'One\nTwo' });
  assert.deepEqual(m.text.split('\n\n').slice(-3), ['Country: Philippines', 'One', 'Two']);
});

test('the country list has names, no doubles, and the nearby ones first', () => {
  const { near, rest } = askCountries();
  const all = [...near, ...rest];
  assert.equal(new Set(all.map((c) => c.code)).size, all.length);
  assert.ok(near.some((c) => c.name === 'Malaysia') && rest.some((c) => c.name === 'Japan'));
  assert.ok(all.every((c) => c.name.length > 2));
});

test('the route takes only what the form offers', () => {
  const ok = parseAsk({ ...good, kind: 'partner' });
  assert.equal(ok.ok && ok.kind, 'partner');
  assert.equal(ok.spam, false);
  assert.equal(parseAsk({ ...good, kind: 'partner', fax: '1' }).spam, true, 'the trap');
  assert.deepEqual(parseAsk({ ...good, kind: 'builder' }).errors, { about: 'Pick the closest one.' }, "a partner's type is not a builder's");
  assert.equal(parseAsk({ ...good, kind: 'toString' }).ok, false);
  assert.ok(parseAsk({ ...good, kind: 'partner', country: 'XX' }).errors.country);
  assert.ok(parseAsk({ ...good, kind: 'partner', name: 'x'.repeat(121) }).errors.name);
  assert.equal(parseAsk({ kind: 'partner', name: { a: 1 }, message: ['x'] }).ok, false);
  for (const email of ['a@b.co, c@d.co', 'a@b.co;c@d.co', 'A <a@b.co>', 'a@b.co\nBcc: c@d.co']) assert.ok(parseAsk({ ...good, kind: 'partner', email }).errors.email, email);
});

test('a reply goes to the visitor, and other emails are sent as before', async () => {
  const sent = [];
  const t = createResendTransport({ apiKey: 'test', from: 'Splash <no-reply@splash.example>', fetch: async (_, init) => (sent.push(JSON.parse(init.body)), new Response('{"id":"1"}')) });
  await t.sendMessage({ to: 'support@splash.example', subject: 'S', text: 'T', replyTo: good.email });
  await t.sendMessage({ to: 'support@splash.example', subject: 'S', text: 'T' });
  assert.equal(sent[0].reply_to, good.email);
  assert.ok(!('reply_to' in sent[1]));
});

test('the route: limited, only to our own address, nothing stored, and nothing the visitor wrote in the log', async () => {
  const { readFileSync } = await import('node:fs');
  const route = readFileSync('app/api/ask/route.ts', 'utf8');
  assert.match(route, /enforceRateLimit\(\{ rule: RATE_LIMITS\.askIp, key: clientIp\(request\)/);
  assert.match(route, /to: BRAND\.supportEmail,/);
  assert.doesNotMatch(route, /lib\/db|insert\(|recordAccess/);
  assert.doesNotMatch(route, /console\.\w+\([^)]*(fields|mail\.)/);
});
