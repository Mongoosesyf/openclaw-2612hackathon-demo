# Result pipeline demo

## File tools

产品包同时提供 `file-runner.mjs`。它在隔离样例中读取 `release-notes.md`，并将唯一匹配的原文替换为指定文本。零匹配返回 `not-found`，多匹配返回 `ambiguous`，两种情况下均保留原文。包内文件断言可用 `fixture`、`operation` 和 `asserts` 编辑。

This is a **scoped demo adapter**, not integrated into OpenClaw production tool execution and not universal DLP. It uses only Node builtins and ESM; no installation is needed. Fixture identifiers, example.invalid emails, phone examples, and fake tokens are all synthetic exhibition inputs, not contact information or usable credentials.

## Contract

`src/result-pipeline.mjs` exports synchronous `processBatch(rows)`:

- Input: a dense JSON array of 0–500 records with exactly `{id, result}`. IDs are unique, nonblank strings of at most 80 UTF-16 code units. IDs are preserved, not trimmed.
- Results support all JSON values with finite numbers, at most 20 child edges from the result root (depth zero), and string values/object keys of at most 20000 UTF-16 code units.
- Output: `{items:[{id,result,tags,severity,fingerprint,duplicateOf}],summary:{total,unique,duplicates,redactions}}`. `duplicateOf` is null or the first matching input ID. Input order is retained.
- No input mutation or raw logging. All input is validated before processing; rejection is a concise `TypeError` starting with `Invalid batch:` and never includes supplied values.
- Plain and null-prototype objects are supported. Own `__proto__`, `constructor`, and `prototype` remain safe data properties. Reject cycles, proxies, accessors, symbols, hidden properties, sparse/extended arrays, custom prototypes, and non-JSON values. Frozen inputs and acyclic shared subtrees are supported.

## Sanitization and fingerprinting

Recursively replace ASCII email patterns with `[REDACTED_EMAIL]`; mainland mobile numbers (including spaced/hyphenated +86 forms) and +1 ten-digit numbers (compact, spaces, hyphens, optional area-code parentheses) with `[REDACTED_PHONE]`. Replace case-insensitive Bearer credentials with `[REDACTED_SECRET]` before other matching.

Credential keys are case/punctuation-insensitive and match suffix families `token(s)`, `apiKey(s)`, `password(s)`, `passwd`, `pwd`, `authorization(s)`, `cookie(s)`, and `secret(s)`. Examples: `access_token`, `X-API-Key`, `db.password`, `clientSecret`, `Set-Cookie`. Their entire value becomes `[REDACTED_SECRET]`, including objects, arrays, null, and numbers; other nested structure is preserved. `token_limit` is not a credential key. Redactions count each regex substitution or whole credential-field replacement; an existing secret marker adds zero.

Fingerprint = lowercase hexadecimal SHA256 of sanitized canonical JSON: recursively sort object keys lexicographically, preserve array order, and use JSON scalar encoding. IDs, tags, and severity are excluded. Negative zero and zero have the same JSON fingerprint. Duplicate matching is batch-local and occurs after redaction.

## Deterministic triage

Use only sanitized string **values**, independently per string; never keys, IDs, or removed secret content. Emit all matching tags in this fixed order, with the strongest severity:

| Tag | Representative matching terms | Severity |
| --- | --- | --- |
| stability | timeout, timed out, crash; 超时, 崩溃 | P1 |
| performance | slow, latency; 缓慢, 延迟 | P2 |
| cost | quota, token limit; 配额, 额度, 令牌限制 | P2 |
| feature | feature request; 功能请求, 功能需求, 新增功能 | P3 |
| general | no other match | P3 |

## Specs and reproduction

Run from the kit directory: `node --test test/result-pipeline.test.mjs`.

`test/spec-cases.mjs` exports `specCases`, an array of `{id, title, run(processBatch)}`. Each synchronous `run` builds isolated synthetic inputs and asserts the contract using `node:assert/strict`; success returns undefined and failure throws. Pass any processor directly, with no test-runner dependency. `specs.json` has `version`, `feature`, and `specs` entries `{testId, spec}`: each language-independent Feature/Asserts text is at most ten lines and `testId` selects the matching case.

For the reproducer, find `specCases.find(c => c.id === 'INTERNATIONAL-PHONE')` and call its `run` with the export from `fixtures/legacy-result-pipeline.mjs`, then with the export from `src/result-pipeline.mjs`. The legacy fixture is an isolated historical snapshot with a genuinely missing +1 matcher, not an output-restoration wrapper or production flag. It passes `NORMAL` but fails `INTERNATIONAL-PHONE`; the live processor passes both. `fixtures/results.json` is directly usable as the input batch.

## Security limits

This is bounded pattern matching, not complete detection of every secret, phone country, email grammar, encoded/obfuscated value, or hostile free text. IDs and object keys are metadata and are preserved verbatim: callers must keep them non-sensitive. Credential containers are intentionally replaced wholesale. There is no total nested-node/byte budget beyond the stated limits; apply transport and resource limits before any production adoption. Fingerprints are unsalted equality identifiers, not authorization tokens. Do not treat the historical fixture as safe processing code or wire this adapter into production execution without a separate integration/security review.

## 展台回归 FB-01

用户输入的 +1 紧凑、空格、连字符及括号区号电话均会替换为 [REDACTED_PHONE]，多个联系人逐一脱敏并计数，原有边界及 +86、国内手机号规则保持不变。

## +1 点分隔电话脱敏，保留 request ID

仅匹配 +1 点分隔电话，+1 后允许一个空格或连字符；沿用现有边界，不匹配 req+1202.555.0100。使用 g 标志进行全局匹配。

## +86 点分隔电话脱敏，保留 request ID

配合 g 标志全局匹配，仅支持 +86 点分隔手机号；国家码后可有一个空格或连字符，沿用现有边界，不匹配 req+86138.0000.0000。
