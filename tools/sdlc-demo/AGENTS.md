# SDLC demo architecture contract

- This module is an isolated adapter for OpenClaw-style `{ id, result }[]`. It does not modify Gateway, credentials, real sessions, or upstream tool execution.
- `src/result-pipeline.mjs` owns pure sanitization, classification, severity and stable deduplication. No I/O, network, raw logging or mutation of caller data. Preserve nested JSON structure and reject invalid boundary inputs without echoing values.
- `specs.json` expresses implementation-independent Feature + Asserts. Tests must verify intent and boundaries, not weaken assertions to make the build green.
- `runtime.mjs` records local evidence; `cli.mjs` owns verification and publication. The loopback server enables `operator.mjs` only in an explicit audience session. Its GitHub writes require same-origin UI requests, operator confirmation and the exhibit owner's logged-in CLI. It cannot merge.
- `fixtures/legacy-result-pipeline.mjs` is an isolated historical defect for reproducible red/green demonstrations. Never import it into the current processor or ship it as the live implementation.
- A source behavior change or repair must update `docs/result-pipeline.md` in the same commit. Generated `.sdlc-demo` artifacts are evidence, not a substitute for tracked product documentation.
- Distinguish local tests, deterministic rules, independent AI Review, remote CI, human acceptance and deployment. Never fabricate a passed state or call the scoped suite an OpenClaw full-repository build.
- Do not change OpenClaw modules, root contracts, existing CI or dependency versions as part of an audience task. Ask before expanding scope.
- Run `node tools/sdlc-demo/cli.mjs check`. Repair failed assertions at the implementation, obtain independent review, then regenerate documentation.
- No automatic merge, force push, destructive reset, secret upload or permission bypass. Ask before commits and remote writes unless the operator has explicitly authorized them for the current audience branch.
