import { createHash } from 'node:crypto';
import { types } from 'node:util';

const SECRET = '[REDACTED_SECRET]';
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const BEARER = /\bBearer\s+[a-z0-9._~+\/=-]+/gi;
const PHONES = [
  /(?<![\w+])\+86[ -]?1[3-9]\d\.\d{4}\.\d{4}(?!\d)/g,
  /(?<![\w+])\+1[ -]?\d{3}\.\d{3}\.\d{4}(?!\d)/g,
  /(?<![\w+])\+1[ -]?(?:\(\d{3}\)|\d{3})[ -]?\d{3}[ -]?\d{4}(?!\d)/g,
  /(?<![\w+])\+86[ -]?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g,
  /(?<![\w+])1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g,
];
const RULES = [
  ['stability', 'P1', /\b(?:time[ -]?out|timed\s+out|crash(?:ed|es|ing)?)\b|超时|崩溃/i],
  ['performance', 'P2', /\b(?:slow(?:er|est)?|latency)\b|缓慢|延迟/i],
  ['cost', 'P2', /\bquota\b|\btoken[\s_-]+limit\b|配额|额度|(?:令牌|token)\s*(?:上限|限额|限制)/i],
  ['feature', 'P3', /\bfeature[\s_-]+requests?\b|功能请求|功能需求|新增功能/i],
];

function invalid(reason) {
  throw new TypeError(`Invalid batch: ${reason}`);
}

// Descriptors avoid invoking getters; proxies and custom prototypes are unsupported.
function objectFields(value) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)) {
    invalid('expected plain object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid('unsupported object prototype');
  }
  const fields = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(fields)) {
    if (typeof key !== 'string' || !fields[key].enumerable || !Object.hasOwn(fields[key], 'value')) {
      invalid('unsupported object property');
    }
    if (key.length > 20000) invalid('object key too long');
  }
  return fields;
}

function arrayFields(value) {
  if (types.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    invalid('expected plain array');
  }
  const fields = Object.getOwnPropertyDescriptors(value);
  const length = fields.length.value;
  if (Reflect.ownKeys(fields).length !== length + 1) invalid('unsupported array property');
  for (let index = 0; index < length; index += 1) {
    const field = fields[index];
    if (!field || !field.enumerable || !Object.hasOwn(field, 'value')) {
      invalid('sparse or accessor array');
    }
  }
  return fields;
}

function validateJson(value, depth, ancestors) {
  if (depth > 20) invalid('result depth exceeds 20');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') {
    if (value.length > 20000) invalid('string too long');
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid('number must be finite');
    return;
  }
  if (typeof value !== 'object' || types.isProxy(value)) invalid('unsupported JSON value');
  if (ancestors.has(value)) invalid('cyclic result');
  ancestors.add(value);
  const fields = Array.isArray(value) ? arrayFields(value) : objectFields(value);
  for (const key of Object.keys(fields)) {
    if (Array.isArray(value) && key === 'length') continue;
    validateJson(fields[key].value, depth + 1, ancestors);
  }
  ancestors.delete(value);
}

function credentialKey(key) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return /(?:tokens?|apikeys?|passwords?|passwd|pwd|authorizations?|cookies?|secrets?)$/.test(normalized);
}

function sanitizeText(value, state) {
  const replace = (pattern, marker) => {
    value = value.replace(pattern, () => {
      state.redactions += 1;
      return marker;
    });
  };
  // Secret detection runs first so phone/email-shaped token material cannot escape.
  replace(BEARER, SECRET);
  replace(EMAIL, '[REDACTED_EMAIL]');
  for (const phone of PHONES) replace(phone, '[REDACTED_PHONE]');
  state.text.push(value);
  return value;
}

function sanitize(value, state) {
  if (typeof value === 'string') return sanitizeText(value, state);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => sanitize(entry, state));
  const result = {};
  for (const key of Object.keys(value)) {
    const raw = value[key];
    let clean;
    if (credentialKey(key)) {
      clean = SECRET;
      if (raw !== SECRET) state.redactions += 1;
    } else {
      clean = sanitize(raw, state);
    }
    // Assignment to __proto__ would change the prototype; an own data property does not.
    Object.defineProperty(result, key, { value: clean, enumerable: true, writable: true, configurable: true });
  }
  return result;
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function classify(text) {
  const matches = RULES.filter(([, , pattern]) => text.some((value) => pattern.test(value)));
  return {
    tags: matches.length ? matches.map(([tag]) => tag) : ['general'],
    severity: matches.length ? matches[0][1] : 'P3',
  };
}

/** Process a bounded JSON batch without mutating inputs or logging raw values. */
export function processBatch(rows) {
  const fields = arrayFields(rows);
  if (fields.length.value > 500) invalid('record count exceeds 500');
  const ids = new Set();
  const records = [];
  for (let index = 0; index < fields.length.value; index += 1) {
    const row = objectFields(fields[index].value);
    if (Object.keys(row).length !== 2 || !Object.hasOwn(row, 'id') || !Object.hasOwn(row, 'result')) {
      invalid('record requires only id and result');
    }
    const id = row.id.value;
    if (typeof id !== 'string' || id.length > 80 || id.trim().length === 0) invalid('invalid record id');
    if (ids.has(id)) invalid('duplicate record id');
    ids.add(id);
    validateJson(row.result.value, 0, new WeakSet());
    records.push({ id, result: row.result.value });
  }

  const firstIds = new Map();
  const state = { redactions: 0, text: [] };
  const items = records.map(({ id, result: raw }) => {
    state.text = [];
    const result = sanitize(raw, state);
    const fingerprint = createHash('sha256').update(canonical(result)).digest('hex');
    const duplicateOf = firstIds.has(fingerprint) ? firstIds.get(fingerprint) : null;
    if (duplicateOf === null) firstIds.set(fingerprint, id);
    return { id, result, ...classify(state.text), fingerprint, duplicateOf };
  });
  return {
    items,
    summary: {
      total: items.length,
      unique: firstIds.size,
      duplicates: items.length - firstIds.size,
      redactions: state.redactions,
    },
  };
}
