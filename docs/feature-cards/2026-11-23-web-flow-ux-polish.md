# Feature card: Web flow usability fixes

## Outcome

When a user chooses a plant from global search, its detail is immediately visible on desktop and mobile. Dynamic Thai labels keep readable word spacing.

## Acceptance criteria

- Choosing a plant search result opens that plant's detail without requiring another selection.
- Behavior works when search starts from another page and when already on Plants.
- Mobile opens the existing detail sheet; desktop shows the existing detail panel.
- Missing plant or stale search result does not show another plant's details as if it matched.
- Existing AI evidence empty state and disabled action remain truthful when confidence is missing.
- Plant evidence and device confirmation labels include a space before dynamic names.
- Search keyboard behavior, alert/device search destinations, and current navigation remain unchanged.

## Scope

In scope: plant result focus across `GreenhouseApp` and `PlantsView`; two Thai spacing corrections; targeted contract coverage and browser QA.

Out of scope: login/Cloudflare Access configuration, real telemetry, AI camera provisioning, analytics/alerts data, new test dependencies, and unrelated flow redesign.

## Affected areas

- UI: global search routing and plant detail view.
- Tests: focused Node contract test using the existing test conventions; manual desktop/mobile browser verification.
- API/database/deployment: none.

## Assumptions and risks

- Search selection should reveal details directly, preserving current page destinations for other result types.
- A plant removed between search indexing and selection must not fall back to the first plant; keep selection semantics truthful.
- No browser automation dependency is added. QA uses the available local browser tooling.

## Owners and order

1. Frontend: implement selected-plant focus and Thai copy spacing.
2. QA: add/adjust targeted UI contract coverage, then verify keyboard, desktop and mobile flows.
