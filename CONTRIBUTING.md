# Contributing to Openflix

Use [Discussions](https://github.com/GilboyJohn/Openflix/discussions) to compare setups and [Issues](https://github.com/GilboyJohn/Openflix/issues) for reproducible bugs. Search existing reports first. For security concerns, use [private reporting](SECURITY.md).

1. Fork the repository, create a branch for one change and install Node.js 24.13 or newer.
2. Run `npm ci --ignore-scripts`. Use `npm run demo` with FFmpeg or set `OPENFLIX_HOME` to a new, private directory outside your checkout.
3. Reproduce the behavior with fictional data. Keep all fixtures redistributable and small. Never attach live credentials, libraries or customer screenshots.
4. Add a regression test. Run `npm test`, `npm audit` and, for interface changes, `npx playwright install chromium` followed by `npm run test:ui`. To use a local Edge installation, set `OPENFLIX_TEST_CHANNEL=msedge`.
5. Open a focused pull request. Describe the problem, affected devices and what you verified. Ask for review. Address review notes and wait for verification before merging.

## Project map

- `server.mjs` serves the public shell and authenticated APIs. Keep owner checks on the server.
- `owner.mjs` provides local administrative commands.
- `lib/` handles storage, identity, drive indexing, cache management, metadata and delivery.
- `public/` contains the web app, offline worker, player and TV navigation. New public files need explicit server registration and, if needed offline, a shell entry.
- `test/` and `e2e/` contain isolated Node and browser checks. Use temporary directories and local loopback ports.

Keep keyboard navigation, reduced motion, small screens and screen readers in scope. A helpful device report includes the OS, browser or TV version, video container and codec, steps and actual result. Use synthetic media and mask identifying details. Give credit for genuine contributions. Be respectful, welcome newcomers and keep feedback specific to the work.

By contributing you confirm you can share your changes under the [project license](LICENSE). Include required third-party notices and attribution.
