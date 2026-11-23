# Web Flow Usability Fixes Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make plant search results open the matching plant detail directly, and correct spacing in dynamic Thai labels.

**Architecture:** Keep search routing in `GreenhouseApp` and detail presentation in `PlantsView`. Pass a one-time plant focus signal through the existing component boundary, consume it to switch to the plant view and open the existing mobile sheet, then clear it. Preserve existing destinations for alerts and devices.

**Tech Stack:** Next.js, React, TypeScript, shadcn/Radix, Tailwind, Node test runner.

**Spec:** `docs/feature-cards/2026-11-23-web-flow-ux-polish.md`

## Global Constraints

- Follow `rule.md`, active release readiness card, and current shadcn/Radix/Tailwind patterns.
- Do not add dependencies or change API, database, authentication, deployment, or demo/real-state behavior.
- Do not modify existing tests to hide failures. Add coverage in current `tests/contracts/plant-search-focus.contract.test.mjs` pattern.
- Preserve user changes already present in the worktree. Do not commit unless explicitly requested.
- Keep test data and browser actions local; do not use production accounts or data.

## Review Focus

Each item must have a matching test in Task 1:

- Search result points to a plant no longer in current greenhouse: no unrelated first plant is presented as the match.
- Selected plant has no confidence/evidence: detail still opens, AI action stays disabled, empty state stays truthful.
- Search result targets alert or device: existing destination and selected-alert behavior stay intact.
- Search from mobile and desktop: result is reachable by keyboard; mobile opens detail sheet and desktop shows detail panel.
- Dynamic Thai names containing spaces or punctuation: evidence and confirmation labels remain readable.

## Task 1: Pin existing UI contracts with regression tests

**Files:**
- Modify: `tests/contracts/plant-search-focus.contract.test.mjs`
- Read: `components/greenhouse/greenhouse-app.tsx`
- Read: `components/greenhouse/views/plants-view.tsx`
- Read: `components/greenhouse/device-command-dialog.tsx`

- [x] Add a focused contract test that captures the one-time plant-focus handoff from global search to `PlantsView`, including clearing/consuming focus.
- [x] Assert a missing selected plant does not fall back to the first plant when a focus target was supplied.
- [x] Assert mobile sheet/detail and desktop detail panel use the focused plant, while the AI evidence action remains disabled without confidence.
- [x] Assert existing alert/device search routing remains present.
- [x] Assert both dynamic Thai labels include the intended separator before names.
- [x] Run `node --test tests/contracts/plant-search-focus.contract.test.mjs`; confirm new assertions fail against current implementation where appropriate.

## Task 2: Implement direct plant-detail focus and copy fixes

**Files:**
- Modify: `components/greenhouse/greenhouse-app.tsx`
- Modify: `components/greenhouse/views/plants-view.tsx`
- Modify: `components/greenhouse/device-command-dialog.tsx`

- [x] Add the smallest one-shot focus state needed when `chooseSearch` selects a plant; preserve existing navigation for other result kinds.
- [x] Pass focus target and consume callback to `PlantsView`; on focus, show individual plant view and open the existing sheet on mobile.
- [x] Ensure a stale/missing focus ID does not display the first plant as the requested result; clear focus after handling.
- [x] Keep manual zone/plant switching and ordinary plant selection behavior intact.
- [x] Add a space in `ยังไม่มีหลักฐานภาพของ {plant.name}` and `ยืนยันการเปิด/ปิด {device.name}` templates.
- [x] Run the targeted contract test and confirm it passes.

## Task 3: Verify flow behavior and regression surface

**Files:**
- Read/verify: changed UI and contract test files.

- [x] Run `node --test tests/contracts/plant-search-focus.contract.test.mjs`.
- [x] Run file-scoped ESLint using `bash scripts/sites-env.sh -- npm exec -- eslint components/greenhouse/greenhouse-app.tsx components/greenhouse/views/plants-view.tsx components/greenhouse/device-command-dialog.tsx tests/contracts/plant-search-focus.contract.test.mjs`.
- [x] Run `npx tsc --noEmit`.
- [x] Start local app and verify search-to-plant on desktop and 390px mobile viewport, including keyboard selection and missing-evidence state.
- [x] Verify alert/device search destinations still work; inspect browser console for errors.
- [x] Run `git diff --check` and inspect final diff, ensuring `.playwright-mcp/` remains ignored and unrelated user changes are untouched.
- [x] Report actual command results and any browser/tool limitations; do not claim production-authenticated flows passed.

## Execution note

Use native execution for this focused UI fix. Ask for plan review before implementation; use the executing-plans skill after approval.

## Verification note

Final checks: contract tests 16/16, ESLint, TypeScript, and `npm test` pass (unit 125, Python 39, rendered HTML 4). Browser QA passed desktop and 390px mobile plant search, keyboard selection, no-evidence detail, and alert/device destinations. Local API calls returned 401 without an Access session; local preview also logged 404 for `/demo` and `/favicon.ico`. QA data was removed from localStorage after the run.
