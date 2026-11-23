# Real authenticated account menu

## Outcome and acceptance criteria

- Sidebar menu shows identity and role from the existing server-side authorization path; no hardcoded demo user.
- Menu lists only server-authorized greenhouse scope (currently GH-01 pilot).
- Sign out navigates to Cloudflare Access logout endpoint.
- Expired sessions and identity/configuration failures show distinct actionable states; API denies unauthenticated requests. The re-login action performs a full document navigation so Cloudflare Access reevaluates the session.
- Keyboard works in expanded and icon-collapsed sidebar. Header profile control remains removed.

## Scope

- In: `GET /api/me`, existing role mapping, authorized pilot scope, sidebar account UI and Cloudflare Access sign-out.
- Out: editing user profile, invitation/membership management, adding greenhouse memberships, changing Cloudflare/Google Access policies, mobile-shell redesign.
- Areas: `app/api/me/route.ts`, `components/greenhouse/app-sidebar.tsx`, `components/greenhouse/site-header.tsx`, `components/greenhouse/greenhouse-app.tsx`, rendered route QA, and staging Worker deployment; no database migration.

## API contract

- `GET /api/me`; requires existing authenticated identity and minimum `viewer` role.
- `200`: `{ user: { email, displayName, role }, greenhouseIds, logoutUrl }`; `Cache-Control: no-store`.
- `401`: existing unauthenticated response; `503`: auth config/JWKS unavailable.
- Greenhouse list uses current server-enforced pilot scope (`GH-01`); not user-specific membership.
- Logout URL is same-origin `/cdn-cgi/access/logout` in Access mode.

## Assumptions, risks, and owners

- Cloudflare Access protects deployed app hostname; local dev may not serve Cloudflare logout endpoint.
- Access logout clears session for all Access apps on matching cookie domain; user must authenticate again for protected pages.
- Deployment target: existing staging Worker `smart-greenhouse-ai-staging`; rollback to prior version with `wrangler rollback --config wrangler.staging.jsonc` if smoke checks fail.
- Main agent owns API contract and implementation; automated QA covers unauthenticated 401/no-store, auth JWT validity, build, and rendered sidebar shell. Staging browser smoke covers profile and re-login; logout and collapsed-sidebar keyboard checks remain open.
- Dependency order: API reuses `authorizeApiRole` and `authorizeGreenhouseScope`; sidebar loads API response; QA validates integrated flow.

## Staging release evidence

- `GET /api/me` without an Access session redirects to the configured Cloudflare Access Google login.
- Rollback target: `e387acb8-e7a6-42c7-bb3c-a3a19309d869` via `wrangler rollback <version-id> --config wrangler.staging.jsonc --yes`.
- Re-login action forces a full page reload after the account endpoint returns 401 so Access reevaluates the session.
- Initial staging smoke on 2026-11-23 found `/api/me` and `/api/sensors?greenhouseId=GH-01` returning 401 after Access allowed the app page.
- Root cause: Cloudflare Access user JWTs use `type: "app"` and a non-empty `sub`; the verifier rejected every `type: "app"` token, including user tokens. It now rejects only service-token claims (`type: "app"` and empty `sub`), and can validate the same signed JWT from the `CF_Authorization` cookie when assertion header is absent.
- Staging version `b2280e6c-a162-4881-a13d-b158a80c4c81` deployed with the auth fix; existing secret bindings preserved. Authenticated `GET /api/me` returned 200 with viewer role and GH-01 scope. UI showed role, pilot scope, and logout option. Simulated 401 → “เข้าสู่ระบบอีกครั้ง” caused full document navigation; `/api/me` returned 200 afterward.
- `/api/sensors?greenhouseId=GH-01` returned 503 `Sensor configuration is temporarily unavailable.` on 2026-11-23. Follow-up found staging D1 had only migrations `0000`–`0003`; `0004` and `0005` were pending. Both were applied after a completed D1 export backup. Authenticated smoke then returned 200 with sensor data. Sensor reports `offline` and `stale`; this is a telemetry freshness issue, separate from the resolved schema error.
- Latest checks: `npm test` passed (89 unit, 39 Python, 4 rendered-route tests); file-scoped ESLint passed with one pre-existing `<img>` warning in `app-sidebar.tsx`. Logout itself was not exercised.
