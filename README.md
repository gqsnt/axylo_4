# Axylo

Everyday charts for web apps and dashboards: faithful to the data, readable everywhere, accessible by default, and honest when the data is wrong.

Import from `axylo` for charts like `line` and `bar` with interaction built in (pass `{ features: [] }` to opt out of the default features), or use the lean `axylo/charts/*` subpaths to choose your own features.

| Document | Contents |
|---|---|
| [docs/01-landscape.md](docs/01-landscape.md) | Phase 1a. Adoption evidence for browser charting libraries and a same-task comparison of ten of them. |
| [docs/02-product-spec.md](docs/02-product-spec.md) | Phase 1b. What Axylo is, first-release scope, acceptance criteria, and the decisions left to the owner. |
| [docs/03-plan-typescript-release.md](docs/03-plan-typescript-release.md) | Phase 2. Public API, architecture and milestones for a 1.0 written in TypeScript. |
| [docs/04-plan-performance.md](docs/04-plan-performance.md) | Phase 3. How performance is measured, improved and guarded, and what would justify Rust. |
| [docs/api/](docs/api/examples.ts) | API examples, type-checked against `packages/axylo/src/index.ts` by `npm run typecheck`. |
| [research/](research/README.md) | The data, harness and screenshots behind Phase 1. |
| [reviews/2026-11-18/ledger.md](reviews/2026-11-18/ledger.md) | The three reviews, what each finding led to, and what was rejected or left undone. |
