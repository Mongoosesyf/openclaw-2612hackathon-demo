import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const EMAIL = '[REDACTED_EMAIL]';
const PHONE = '[REDACTED_PHONE]';
const SECRET = '[REDACTED_SECRET]';
const row = (result, suffix = 'one') => ({ id: `synthetic-${suffix}`, result });
const hash = (text) => createHash('sha256').update(text).digest('hex');

function rejected(processBatch, input) {
  assert.throws(() => processBatch(input), (error) => {
    assert.ok(error instanceof TypeError);
    assert.match(error.message, /^Invalid batch: [a-zA-Z0-9 ]+$/);
    assert.ok(error.message.length < 100);
    assert.ok(!error.message.includes('synthetic-sensitive-marker'));
    return true;
  });
}

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

// Every run is synchronous, isolated, and accepts either the live or legacy processor.
// Identifiers and all contact/credential values below are synthetic exhibition data.
export const specCases = [
  {
    id: 'NORMAL',
    title: 'Preserve ordinary structured results and assign stability priority',
    run(processBatch) {
      const result = { message: 'Synthetic fixture: timeout after three retries', attempts: 3, ok: false };
      const output = processBatch([row(result)]);
      assert.deepEqual(output.items[0].result, result);
      assert.equal(output.items[0].id, 'synthetic-one');
      assert.deepEqual(output.items[0].tags, ['stability']);
      assert.equal(output.items[0].severity, 'P1');
      assert.equal(output.items[0].duplicateOf, null);
      assert.match(output.items[0].fingerprint, /^[a-f0-9]{64}$/);
      assert.deepEqual(output.summary, { total: 1, unique: 1, duplicates: 0, redactions: 0 });
      assert.deepEqual(Object.keys(output).sort(), ['items', 'summary']);
      assert.deepEqual(Object.keys(output.items[0]).sort(), ['duplicateOf', 'fingerprint', 'id', 'result', 'severity', 'tags']);
    },
  },
  {
    id: 'NESTED-PRIVACY',
    title: 'Redact nested contacts and credentials while preserving other JSON structure',
    run(processBatch) {
      const output = processBatch([row({
        message: 'Synthetic fixture',
        contacts: [{ email: 'nested@example.invalid', phone: '13800000000' }, null, false, 7],
        details: { API_KEY: 'fake-synthetic-api-key', deeper: ['another@example.invalid'] },
      })]);
      assert.deepEqual(output.items[0].result, {
        message: 'Synthetic fixture',
        contacts: [{ email: EMAIL, phone: PHONE }, null, false, 7],
        details: { API_KEY: SECRET, deeper: [EMAIL] },
      });
      assert.equal(output.summary.redactions, 4);
      assert.deepEqual(output.items[0].tags, ['general']);
      assert.equal(output.items[0].severity, 'P3');
    },
  },
  {
    id: 'INTERNATIONAL-PHONE',
    title: 'Redact synthetic +1 spaced/hyphenated and +86 phone formats',
    run(processBatch) {
      const numbers = [
        '+1 202 555 0100', '+1-202-555-0101', '+12025550102', '+1 (202) 555-0103',
        '+86 13800000000', '+86-138-0000-0000', '+8613800000000', '138-0000-0000',
      ];
      const output = processBatch([row({ label: 'Synthetic contacts only', numbers })]);
      assert.deepEqual(output.items[0].result.numbers, numbers.map(() => PHONE));
      assert.equal(output.summary.redactions, numbers.length);
      const mixed = processBatch([row('Synthetic: +1 202-555-0100 / +86 13800000000')]);
      assert.equal(mixed.items[0].result, `Synthetic: ${PHONE} / ${PHONE}`);
      assert.equal(mixed.summary.redactions, 2);
    },
  },
  {
    id: 'BEARER',
    title: 'Remove Bearer token material before classification',
    run(processBatch) {
      const output = processBatch([row({
        message: 'Synthetic: Bearer fake-synthetic-token_limit.123 then bearer FAKE_QUOTA_TOKEN',
        headers: { Authorization: 'Bearer fake-synthetic-authorization' },
      })]);
      assert.deepEqual(output.items[0].result, {
        message: `Synthetic: ${SECRET} then ${SECRET}`,
        headers: { Authorization: SECRET },
      });
      assert.deepEqual(output.items[0].tags, ['general']);
      assert.equal(output.items[0].severity, 'P3');
      assert.equal(output.summary.redactions, 3);
    },
  },
  {
    id: 'DUPLICATE-CANONICAL',
    title: 'Hash sanitized JSON canonically and link duplicates to the first id',
    run(processBatch) {
      const first = { z: [{ b: 2, a: 'first@example.invalid' }], a: { y: true, x: null } };
      const second = { a: { x: null, y: true }, z: [{ a: 'second@example.invalid', b: 2 }] };
      const third = { a: { y: true, x: null }, z: [{ b: 2, a: 'third@example.invalid' }] };
      const output = processBatch([row(first, 'first'), row(second, 'second'), row(third, 'third'), row([2, 1], 'different')]);
      const expectedHash = hash('{"a":{"x":null,"y":true},"z":[{"a":"[REDACTED_EMAIL]","b":2}]}');
      assert.equal(output.items[0].fingerprint, expectedHash);
      assert.equal(output.items[1].fingerprint, expectedHash);
      assert.equal(output.items[2].fingerprint, expectedHash);
      assert.deepEqual(output.items.map((item) => item.duplicateOf), [null, 'synthetic-first', 'synthetic-first', null]);
      assert.deepEqual(output.summary, { total: 4, unique: 2, duplicates: 2, redactions: 3 });
      const ordered = processBatch([row([1, 2], 'forward'), row([2, 1], 'reverse')]);
      assert.notEqual(ordered.items[0].fingerprint, ordered.items[1].fingerprint);
      assert.deepEqual(processBatch([row(first, 'repeat')]).items[0].fingerprint, expectedHash);
    },
  },
  {
    id: 'NO-INPUT-MUTATION',
    title: 'Accept frozen inputs and return independent nested copies',
    run(processBatch) {
      const input = freeze([row({ label: 'Synthetic', contacts: [{ email: 'frozen@example.invalid' }], password: 'fake-synthetic-password' })]);
      const before = JSON.stringify(input);
      const first = processBatch(input);
      assert.equal(JSON.stringify(input), before);
      assert.notEqual(first.items[0].result, input[0].result);
      assert.notEqual(first.items[0].result.contacts, input[0].result.contacts);
      assert.notEqual(first.items[0].result.contacts[0], input[0].result.contacts[0]);
      first.items[0].result.contacts[0].email = 'Changed synthetic output';
      first.items[0].tags.push('changed');
      assert.equal(JSON.stringify(input), before);
      assert.equal(processBatch(input).items[0].result.contacts[0].email, EMAIL);
      assert.deepEqual(processBatch(input).items[0].tags, ['general']);
      const shared = { label: 'Synthetic shared JSON subtree' };
      const aliased = processBatch([row({ a: shared, b: shared })]);
      assert.deepEqual(aliased.items[0].result.a, aliased.items[0].result.b);
      assert.notEqual(aliased.items[0].result.a, aliased.items[0].result.b);
    },
  },
  {
    id: 'EMPTY',
    title: 'Return a zero summary for an empty batch',
    run(processBatch) {
      assert.deepEqual(processBatch([]), { items: [], summary: { total: 0, unique: 0, duplicates: 0, redactions: 0 } });
    },
  },
  {
    id: 'MALFORMED',
    title: 'Reject malformed records and non-JSON values with bounded safe errors',
    run(processBatch) {
      const cyclic = { label: 'synthetic-sensitive-marker' };
      cyclic.self = cyclic;
      const badInputs = [
        undefined, null, {}, 'synthetic-sensitive-marker', 7,
        [null], [[]], [{}], [{ id: 'synthetic-sensitive-marker' }],
        [{ result: null }], [{ id: 3, result: null }], [{ id: '', result: null }],
        [{ id: '   ', result: null }], [{ id: 's'.repeat(81), result: null }],
        [{ id: 'synthetic-sensitive-marker', result: null, extra: true }],
        [row(null), row(true)], [row(undefined)], [row(NaN)], [row(Infinity)], [row(-Infinity)],
        [row(1n)], [row(Symbol('synthetic-sensitive-marker'))], [row(() => {})],
        [row(new Date(0))], [row(new Map())], [row(new Set())], [row(new Uint8Array(2))],
        [row(cyclic)], [row({ password: cyclic })],
      ];
      for (const input of badInputs) rejected(processBatch, input);
    },
  },
  {
    id: 'MIXED-SECRETS',
    title: 'Protect credential-key variants and count actual replacements',
    run(processBatch) {
      const credentials = {
        token: 'fake-synthetic-token', apiKey: 'fake-synthetic-api-key', PASSWORD: 'fake-synthetic-password',
        authorization: 'Bearer fake-synthetic-header', Cookie: 'fake-synthetic-cookie',
        access_token: 'fake-synthetic-access', 'X-API-Key': 'fake-synthetic-xkey',
        refreshToken: ['fake-synthetic-refresh'], clientSecret: { nested: 'fake-synthetic-secret' },
        'Set-Cookie': 'fake-synthetic-session', 'db.password': 123, proxy_authorization: null,
        sessionToken: false, already: SECRET,
      };
      const output = processBatch([row({
        label: 'Synthetic mixed secrets', credentials,
        message: 'Synthetic: person@example.invalid and 13800000000 and Bearer fake-synthetic-token',
        token_limit: 'token limit reached',
      })]);
      const expected = Object.fromEntries(Object.keys(credentials).map((key) => [key, SECRET]));
      assert.deepEqual(output.items[0].result.credentials, expected);
      assert.equal(output.items[0].result.message, `Synthetic: ${EMAIL} and ${PHONE} and ${SECRET}`);
      assert.equal(output.items[0].result.token_limit, 'token limit reached');
      assert.equal(output.summary.redactions, 16);
      assert.deepEqual(output.items[0].tags, ['cost']);
      assert.equal(output.items[0].severity, 'P2');
      const onlySecrets = processBatch([row({ token: 'fake-synthetic-quota-token limit crash slow', apiKey: 'fake-synthetic-feature request' })]);
      assert.deepEqual(onlySecrets.items[0].tags, ['general']);
      assert.equal(onlySecrets.items[0].severity, 'P3');
      const again = processBatch(output.items.map(({ id, result }) => ({ id, result })));
      assert.equal(again.summary.redactions, 0);
      assert.equal(again.items[0].fingerprint, output.items[0].fingerprint);
    },
  },
  {
    id: 'DEPTH',
    title: 'Accept depth 20 and reject depth 21, including under secret keys',
    run(processBatch) {
      const nest = (depth) => {
        let value = 'Synthetic depth leaf';
        for (let index = 0; index < depth; index += 1) value = index % 2 ? { child: value } : [value];
        return value;
      };
      assert.deepEqual(processBatch([row(nest(20))]).items[0].result, nest(20));
      rejected(processBatch, [row(nest(21))]);
      rejected(processBatch, [row({ password: nest(20) })]);
      assert.deepEqual(processBatch([row({ password: nest(19) })]).items[0].result, { password: SECRET });
    },
  },
  {
    id: 'PROTOTYPE-BOUNDARIES',
    title: 'Safely preserve own __proto__ and reject proxies, accessors, and exotic shapes',
    run(processBatch) {
      const value = JSON.parse('{"__proto__":{"sdlcSyntheticPolluted":true,"email":"proto@example.invalid"},"constructor":{"prototype":{"label":"Synthetic boundary"}},"prototype":"Synthetic data"}');
      const output = processBatch([row(value)]).items[0].result;
      assert.equal(Object.getPrototypeOf(output), Object.prototype);
      assert.ok(Object.hasOwn(output, '__proto__'));
      assert.deepEqual(output.__proto__, { sdlcSyntheticPolluted: true, email: EMAIL });
      assert.equal(Object.hasOwn(Object.prototype, 'sdlcSyntheticPolluted'), false);
      assert.deepEqual(output.constructor, { prototype: { label: 'Synthetic boundary' } });
      const nullObject = Object.create(null);
      nullObject.email = 'nullproto@example.invalid';
      const nullRow = Object.assign(Object.create(null), { id: 'synthetic-null-proto', result: nullObject });
      assert.deepEqual(processBatch([nullRow]).items[0].result, { email: EMAIL });
      let calls = 0;
      const accessor = {};
      Object.defineProperty(accessor, 'message', { enumerable: true, get() { calls += 1; return 'synthetic-sensitive-marker'; } });
      const accessorRow = { id: 'synthetic-accessor' };
      Object.defineProperty(accessorRow, 'result', { enumerable: true, get() { calls += 1; return null; } });
      const accessorArray = [row(null)];
      Object.defineProperty(accessorArray, '0', { enumerable: true, get() { calls += 1; return row(null); } });
      rejected(processBatch, [row(accessor)]);
      rejected(processBatch, [accessorRow]);
      rejected(processBatch, accessorArray);
      assert.equal(calls, 0);
      const hidden = Object.defineProperty({}, 'hidden', { value: 'synthetic-sensitive-marker' });
      const symbol = { [Symbol('synthetic')]: 'synthetic-sensitive-marker' };
      const extraArray = Object.assign([1], { extra: 'synthetic-sensitive-marker' });
      const symbolArray = Object.assign([1], { [Symbol('synthetic')]: true });
      class SyntheticClass { constructor() { this.label = 'Synthetic'; } }
      class SyntheticArray extends Array {}
      for (const unsupported of [hidden, symbol, extraArray, symbolArray, new Array(1), new SyntheticClass(), new SyntheticArray()]) {
        rejected(processBatch, [row(unsupported)]);
      }
      rejected(processBatch, new Array(1));
      rejected(processBatch, [Object.create({ id: 'synthetic-inherited', result: null })]);
      const proxy = new Proxy({ label: 'Synthetic' }, { get() { calls += 1; throw new Error('synthetic-sensitive-marker'); } });
      rejected(processBatch, [row(proxy)]);
      rejected(processBatch, new Proxy([], {}));
      rejected(processBatch, [new Proxy(row(null), {})]);
      const revocable = Proxy.revocable({}, {});
      revocable.revoke();
      rejected(processBatch, [row(revocable.proxy)]);
      assert.equal(calls, 0);
    },
  },
  {
    id: 'DETERMINISTIC-TRIAGE',
    title: 'Apply fixed category order and strongest severity from sanitized values only',
    run(processBatch) {
      const values = [
        'Synthetic: crash and slow latency, quota and feature request',
        'Synthetic: latency', 'Synthetic: token limit reached', 'Synthetic: feature request',
        'Synthetic: ordinary text', 'Synthetic: timed out', 'Synthetic: 超时 崩溃 延迟 配额 功能请求',
        { message: 'Synthetic: slow', hidden_password: 'fake-synthetic-crash' },
        { crash: 'Synthetic ordinary value', token: 'fake-synthetic-quota' },
        ['Synthetic: token', 'limit'],
      ];
      const input = values.map((value, index) => row(value, `triage-${index}`));
      const output = processBatch(input);
      assert.deepEqual(output.items.map(({ tags, severity }) => ({ tags, severity })), [
        { tags: ['stability', 'performance', 'cost', 'feature'], severity: 'P1' },
        { tags: ['performance'], severity: 'P2' }, { tags: ['cost'], severity: 'P2' },
        { tags: ['feature'], severity: 'P3' }, { tags: ['general'], severity: 'P3' },
        { tags: ['stability'], severity: 'P1' },
        { tags: ['stability', 'performance', 'cost', 'feature'], severity: 'P1' },
        { tags: ['performance'], severity: 'P2' }, { tags: ['general'], severity: 'P3' },
        { tags: ['general'], severity: 'P3' },
      ]);
      assert.deepEqual(processBatch(input), output);
      const reversedKeys = processBatch([row({ z: 'Synthetic: quota', a: 'Synthetic: crash' }, 'z'), row({ a: 'Synthetic: crash', z: 'Synthetic: quota' }, 'a')]);
      assert.deepEqual(reversedKeys.items[0].tags, reversedKeys.items[1].tags);
      assert.equal(reversedKeys.items[1].duplicateOf, 'synthetic-z');
    },
  },
  {
    id: 'SIZE-LIMITS',
    title: 'Enforce exact record, id, key, and string boundaries',
    run(processBatch) {
      const maximum = Array.from({ length: 500 }, (_, index) => row('Synthetic bounded batch', `limit-${index}`));
      assert.deepEqual(processBatch(maximum).summary, { total: 500, unique: 1, duplicates: 499, redactions: 0 });
      rejected(processBatch, [...maximum, row(null, 'overflow')]);
      assert.equal(processBatch([{ id: 's'.repeat(80), result: null }]).items[0].id.length, 80);
      assert.equal(processBatch([row('s'.repeat(20000))]).items[0].result.length, 20000);
      rejected(processBatch, [row('s'.repeat(20001))]);
      rejected(processBatch, [row({ password: 's'.repeat(20001) })]);
      const key = 's'.repeat(20000);
      assert.ok(Object.hasOwn(processBatch([row({ [key]: true })]).items[0].result, key));
      rejected(processBatch, [row({ ['s'.repeat(20001)]: true })]);
      rejected(processBatch, [{ id: 's'.repeat(81), result: null }]);
    },
  },
  {
    id: 'JSON-PRIMITIVES',
    title: 'Support every JSON primitive and distinguish JSON types in fingerprints',
    run(processBatch) {
      const values = [null, false, true, 0, -0, 3.5, 'Synthetic scalar', [], {}];
      const output = processBatch(values.map((value, index) => row(value, `primitive-${index}`)));
      output.items.forEach((item, index) => {
        assert.deepEqual(item.result, values[index]);
        assert.deepEqual(item.tags, ['general']);
        assert.equal(item.severity, 'P3');
        assert.equal(item.fingerprint, hash(JSON.stringify(values[index])));
      });
      assert.equal(output.items[4].duplicateOf, 'synthetic-primitive-3');
      assert.deepEqual(output.summary, { total: 9, unique: 8, duplicates: 1, redactions: 0 });
      const distinctions = processBatch([row(1, 'number'), row('1', 'string'), row([1], 'array'), row({ value: 1 }, 'object')]);
      assert.equal(distinctions.summary.unique, 4);
    },
  },
  {
    id: 'SYNTHETIC-FIXTURES',
    title: 'Keep the exhibition fixture batch synthetic and directly processable',
    run(processBatch) {
      const fixtures = JSON.parse(readFileSync(new URL('../fixtures/results.json', import.meta.url), 'utf8'));
      assert.ok(fixtures.length > 0);
      assert.ok(fixtures.every(({ id }) => id.startsWith('synthetic-')));
      const before = JSON.stringify(fixtures);
      const output = processBatch(fixtures);
      assert.equal(output.summary.total, fixtures.length);
      assert.equal(output.summary.duplicates, 1);
      assert.ok(output.summary.redactions > 0);
      assert.equal(JSON.stringify(fixtures), before);
      // International coverage is asserted by INTERNATIONAL-PHONE, not hidden here.
      assert.ok(!JSON.stringify(output).includes('@example.invalid'));
      assert.ok(!JSON.stringify(output).includes('fake-synthetic-'));
    },
  },
];
