# Contributing to PopKit

Thanks for taking a look. This document covers the mechanics — setup, tests,
what CI checks. For the architectural reasoning behind *why* the code is
shaped the way it is, read [docs/CLAUDE.md](docs/CLAUDE.md) before making a
non-trivial change; several things that look like arbitrary choices are
actually invariants with a test enforcing them.

## Setup

Requires Node ≥20.10, npm ≥10, PHP ≥8.1, and Composer.

```bash
git clone https://github.com/skm16/PopKit.git
cd PopKit
npm install
composer install
```

For anything beyond a lint/unit-test loop you'll also want
[`@wordpress/env`](https://developer.wordpress.org/block-editor/reference-guides/packages/packages-env/)
(installed as a dev dependency, driven by Docker) to run a real WordPress
instance:

```bash
npm run env:start   # boots WordPress + MySQL in Docker, activates the plugin
npm run env:stop
```

## Building

```bash
npm run build         # dist/frontend.{js,css}, dist/editor.js — run in place
npm run start:frontend  # watches src/styles + src/frontend, rebuilds on save
npm run build:zip     # full release archive at build/popkit.zip
```

`dist/` is a build artifact and isn't committed. If you're running the plugin
from a git checkout in `wp-content/plugins/`, run `npm run build` (or
`start:frontend` during frontend work) before activating it — an unbuilt
checkout has no assets to enqueue.

## Tests

| Command | What it runs | Needs WordPress? |
|---|---|---|
| `composer run test:unit` | Pure-logic PHP suite | No |
| `composer run test:integration` | WordPress-integration PHP suite | Yes |
| `composer run test` | Both, in order | Yes |
| `npm run test:unit:js` | Jest — frontend logic, clock/schedule math, conditions | No |
| `npm run test:e2e` | Playwright — real browser, admin UI, accessibility | Yes |

"Needs WordPress" means `npm run env:start` first, or a `WP_TESTS_DIR` /
`WP_PHPUNIT__DIR` pointed at a WordPress test install for the PHP integration
suite.

## Linting

```bash
npm run lint        # ESLint + Stylelint
composer run lint    # PHPCS, WordPress Coding Standards ruleset
npm run format       # auto-format JS/CSS (wp-scripts format)
composer run lint:fix  # auto-fix safely-fixable PHPCS violations
```

## Before opening a PR

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs six jobs on
every push and PR: PHP lint + unit tests (PHP 8.1 and 8.3), JS lint + unit
tests + bundle-size budgets, the Playwright suite, a WordPress integration
run, and [Plugin Check](https://wordpress.org/plugins/plugin-check/) against
the built release tree. All of it is runnable locally with the commands
above — there's no CI-only step.

A few things worth knowing before you're surprised by a failure:

- **Bundle size is a hard budget, not a target.** `dist/frontend.js` is capped
  at 8 KB gzipped, `dist/frontend.css` at 4 KB (`.size-limit.json`, checked by
  `npm run size`). If a change needs more room, that's a conversation to have
  in the PR — the fix usually isn't "raise the budget."
- **No regular expression may run against author-supplied or visitor-supplied
  input**, on either side of the wire. PHP has no dependable per-match
  wall-clock timeout, and JS has the equivalent problem for pathological
  patterns; both matter here because URL targeting is user-configured.
  `tests/php/unit/test-no-regex-invariant.php` and
  `tests/js/no-regex-invariant.test.js` enforce this by tokenizing/scanning
  the relevant source trees, not by convention. If you need pattern matching,
  extend the closed match language in `Popkit\Url_Matcher` instead of reaching
  for `preg_match`.
- **No wall-clock read (`Date.now()`, `new Date()`) in the frontend schedule
  path.** Schedule evaluation runs against a server-corrected clock so a
  visitor's local clock being wrong doesn't affect targeting.
  `tests/js/no-wall-clock-invariant.test.js` scans for this.
- **Cache safety.** Server-side rendering never varies by visitor — anything
  that depends on login state, device, referrer, UTM params, or current time
  is evaluated in the browser against a small config payload, so a page cache
  can serve one HTML response to every visitor correctly. If a change makes
  server output depend on `$_SERVER`, cookies, or similar, it's very likely
  wrong; see docs/CLAUDE.md → Hard constraints for the full rule.
- **Accessibility invariants have a corresponding Playwright assertion.** If
  you add a UI surface, add its test in the same PR — see
  docs/CLAUDE.md → Hard constraints → Accessibility for the list of what's
  already covered (focus trapping, focus return, close-button hit area,
  reduced motion, etc.) so you're extending it rather than duplicating it.

## Project structure, briefly

```
includes/     PHP — post type, meta, REST, conditions, rendering
src/editor/   Block editor sidebar (React, via @wordpress/*)
src/classic/  Classic editor meta boxes (vanilla JS)
src/frontend/ Frontend runtime — dialog, triggers, conditions, reflow, media
src/styles/   Frontend and classic-editor CSS
tests/php/    PHPUnit — unit/ (no WordPress) and integration/ (needs it)
tests/js/     Jest
tests/e2e/    Playwright
docs/         Architecture invariants and data model
tools/        Build/packaging/CI-support scripts (Node, no framework)
```

## License

By contributing, you agree your contribution is licensed under both
GPL-2.0-or-later and MIT — see [LICENSE.md](LICENSE.md) — the same
dual-license terms as the rest of the project.
