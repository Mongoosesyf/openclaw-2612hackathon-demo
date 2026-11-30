# Portable SDLC exhibit

- Keep the browser service on loopback. Remote GitHub mutations require the selected exhibit repository, a public audience branch, and explicit operator confirmation.
- Use synthetic data in examples and tests. Keep local state and credentials outside Git. The browser guides work in a separate terminal and displays evidence from the selected workshop checkout.
- Update `docs/result-pipeline.md` whenever product source changes. Run `node tools/sdlc-demo/cli.mjs check`, then build and test the archive.
- Only describe evidence produced by the current commit and matching archive. Keep PR merge under human control.
