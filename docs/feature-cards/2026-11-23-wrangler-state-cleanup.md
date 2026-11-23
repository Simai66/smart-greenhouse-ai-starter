# Wrangler local state cleanup

## Outcome and acceptance criteria

- Wrangler local state and temporary files never enter Git.
- `npm run dev:clean` removes `.wrangler/state` and `.wrangler/tmp` before starting the existing Vite dev command.

## Scope

- In: local developer workflow and ignore rules.
- Out: Cloudflare credentials, remote Worker state, deployed resources, and dependency upgrades.
- Areas: `.gitignore`, `package.json`; no API, database, or deployment changes.

## Assumptions and risks

- Existing `/.wrangler/` ignore rule already covers both state paths.
- These directories contain disposable local Wrangler cache/state only; deploy credentials and source files are outside cleanup paths.
- Main agent owns implementation and verification. Cleanup command itself will not be run against the current workspace because it would delete existing local state.

## Verification

- Confirm Git ignores both paths and inspect the exact `dev:clean` command.
- Run `git diff --check`.
