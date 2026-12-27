# Contributing to Openflix

Use [Discussions](https://github.com/GilboyJohn/Openflix/discussions) to compare setups and [Issues](https://github.com/GilboyJohn/Openflix/issues) for reproducible bugs. Search existing reports first. For security concerns, use [private reporting](SECURITY.md).

## Choose a task

A short example that another household can reproduce is a useful starting
point. For a new library source, a format change or a change to who can see
a profile, discuss the scope before writing code. Keep related work on one
branch and link any earlier issue or pull request.

## Report a problem

Use the [bug form](https://github.com/GilboyJohn/Openflix/issues/new?template=bug_report.yml).
Give the version, device, source type and the shortest sequence you tried.
Compare the expected result with the actual one. For example, if an episode
vanishes after a rescan, say whether its folder was available at the time.
Include the container and codecs for playback problems. A report can be
intermittent or based on source inspection. Say which parts you observed,
what remains unknown and how often you saw it.

For an unclear instruction, link the exact section and explain what you tried.
For a [feature proposal](https://github.com/GilboyJohn/Openflix/issues/new?template=feature_request.yml),
give an example of a viewer or owner task and how to tell when it works.

## Develop and test

1. Fork the repository, create a branch for one change and install Node.js 24.13 or newer.
2. Run `npm ci --ignore-scripts`. Use `npm run demo` with FFmpeg or set `OPENFLIX_HOME` to a new, private directory outside your checkout.
3. Reproduce the behavior with fictional data. Keep all fixtures redistributable and small. Never attach live credentials, libraries or customer screenshots.
4. Add a regression test. Run `npm test`, `npm audit` and, for interface changes, `npx playwright install chromium` followed by `npm run test:ui`. To use a local Edge installation, set `OPENFLIX_TEST_CHANNEL=msedge`.
5. Open a focused pull request. Describe the problem, affected devices and what you verified. Ask for review. Address review notes and wait for verification before merging.

## Request review

The author owns the final diff, including suggestions from automated tools.
Read the surrounding code and explain how the change affects owners, guests
and disconnected devices. Include an observed before-and-after result, the
checks you ran and their outcome. Name any hardware or media you could not
test. Leave the pull request in draft while key questions are open.

For a screenshot, use the [demo library](README.md#try-the-demo) with a
fictional profile. A view of the episode list is useful. A terminal with the
owner PIN is sensitive. Check the page on both a narrow and a wide display,
give the image descriptive alt text and explain the action in a caption.
For docs-only patches, check the rendered links and relevant examples.

## Project map

- `server.mjs` serves the public shell and authenticated APIs. Keep owner checks on the server.
- `owner.mjs` provides local administrative commands.
- `lib/` handles storage, identity, drive indexing, cache management, metadata and delivery.
- `public/` contains the web app, offline worker, player and TV navigation. New public files need explicit server registration and, if needed offline, a shell entry.
- `test/` and `e2e/` contain isolated Node and browser checks. Use temporary directories and local loopback ports.

Keep keyboard navigation, reduced motion, small screens and screen readers in scope. A helpful device report includes the OS, browser or TV version, video container and codec, steps and actual result. Use synthetic media and mask identifying details. Give credit for genuine contributions. Be respectful, welcome newcomers and keep feedback specific to the work.

By contributing you confirm you can share your changes under the [project license](LICENSE). Include required third-party notices and attribution.
