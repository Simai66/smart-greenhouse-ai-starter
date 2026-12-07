# Feature card: Replace existing automated test suite

Status: Complete (2026-11-23)

## Outcome and acceptance criteria

- Replace current automated tests with a suite organized around observable behavior and stable contracts.
- Preserve coverage for existing release-critical behavior: auth and authorization, input validation, telemetry freshness/idempotency, command lifecycle and audit atomicity, image upload/detection validation, greenhouse isolation, and edge-agent behavior.
- Tests run deterministically with isolated state, actionable failure output, and no new test dependency.
- `npm test` runs the complete replacement suite, including Python agent checks and rendered HTML smoke coverage.
- No production behavior, database schema, deployment, or firmware changes.
- Full `npm test` gate passes: 122 Node tests, 39 Python tests, build, and 4 rendered HTML smoke tests.
- `npx tsc --noEmit`, `npm run lint`, and `git diff --check` pass.

## Scope

- In: Node and Python tests, shared test fixtures/helpers, test commands, this feature card.
- Out: production implementation changes, new test framework dependencies, hardware or deployed-service tests.

## Affected areas

- Tests: `tests/`, `edge-agent/test_*.py`.
- Config: `package.json` test scripts if needed.
- No UI/API/runtime changes.

## Assumptions and risks

- Use Node built-in `node:test` and Python `unittest` already in project.
- Old test files may be replaced or removed as requested; preserve behavioral guarantees by porting meaningful assertions.
- Current tests may encode implementation details or duplicate scenarios; remove only after equivalent behavior coverage exists.

## Owner and dependency order

1. Main agent: inventory old coverage and critical contracts. Complete.
2. Main agent: reorganize tests by domain, security, integration, and contract; wire discovery. Complete.
3. QA: run focused suites, then full gate; report residual gaps. Complete.
