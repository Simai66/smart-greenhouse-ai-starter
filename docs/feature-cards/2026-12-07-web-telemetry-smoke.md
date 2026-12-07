# Web dashboard telemetry smoke

- Outcome: operators can read the latest A/B soil moisture on desktop and mobile using the existing sensor API.
- Acceptance: show each point, value, freshness, reading config and source. Loading, missing, stale, invalid and failed requests are visible. Refresh fetches sensors and late responses cannot replace newer greenhouse data.
- Scope: dashboard UI and local D1 fixture for GH-01. Browser demo controls retain their simulated behavior. No history API, schema changes, remote writes, or hardware commissioning.
- Risk: the API returns latest samples only. Local fixture readings are synthetic and restricted to an isolated Worker. Hosted identity is required outside the local smoke test.
- Order: main agent owns frontend and fixture, then verifies both layouts and the existing release checks.
- Release posture: see [PM release readiness](2026-08-11-pm-release-readiness.md).
