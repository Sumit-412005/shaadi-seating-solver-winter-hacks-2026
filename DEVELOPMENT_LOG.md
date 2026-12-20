# Shaadi Seating Solver — Development Log

> **Related Documents**: [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) | [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) | [ARCHITECTURE.md](./ARCHITECTURE.md)

## Permanent Documentation Protocol

Every contributor and AI coding agent must follow this protocol on every major task:
- **Before starting**: Read all four authoritative documents, verify they reflect the repository, and treat them as the source of truth.
- **After completing**: Update any affected documents (`PROJECT_CONTEXT.md`, `PROJECT_REQUIREMENTS.md`, `ARCHITECTURE.md`), append a dated entry here, and cross-check all four documents for consistency. Never invent test results, implementation status, or deployment status.

---

## 2026-12-17 — Task 1: Complete Project Architecture & Authoritative Documentation

### Summary
Completed Milestone 1 by designing the complete system architecture for **Shaadi Seating Solver** and creating the four authoritative root documentation files. No application source code, dependencies, or AWS resources were created, per Task 1 constraints.

### Files Created
1. [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) — Project overview, 400-guest problem statement, target personas, 12 core features, 6 end-to-end user workflows, JS+JSDoc / React / AWS technology stack, current Milestone 1 status, planned setup commands, and Permanent Documentation Protocol.
2. [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) — Functional requirements (`FR-01` through `FR-12`), formal hard constraints (`HC-01` through `HC-07`), soft preferences (`SP-01` through `SP-05`) with weights, non-functional requirements (`NFR-01` through `NFR-08`), acceptance criteria, edge-case behavior matrix, and milestone mapping.
3. [ARCHITECTURE.md](./ARCHITECTURE.md) — Seven-module clean architecture and import boundaries, planned monorepo folder structure, JSDoc domain models, DynamoDB single-table schema (`PK`, `SK`, `GSI1`, `GSI2`, optimistic locking, transactions), `/api/v1` REST API contracts, $O(G+T+C)$ feasibility pre-check and `HC-01`..`HC-07` validator design, 4-phase pure-JS seating optimization algorithm (constructive + repair, multi-start Simulated Annealing, seat slot assignment, explanations), incremental vs. full RSVP re-optimization strategy, data flow diagrams, AWS SAM + Step Functions + Cognito + Amplify design, security architecture, testing strategy, ADRs (`ADR-001`..`ADR-007`), and development milestones (`M1`..`M8`).
4. [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md) — Initialized chronological engineering log with this entry.

### Commands Executed
- `Get-ChildItem -Force -Path .` — Confirmed empty workspace prior to creating documentation, and verified post-creation that only the four `.md` files exist in the project root.

### Tests Performed
- **None executed.** Task 1 is strictly architecture and documentation; no source code or test suites exist yet.

### Outcomes & Consistency Verification
- Verified consistent terminology across all four documents:
  - Hard constraint IDs (`HC-01`..`HC-07`), soft preference IDs (`SP-01`..`SP-05`), and functional requirement IDs (`FR-01`..`FR-12`) match across `PROJECT_REQUIREMENTS.md` and `ARCHITECTURE.md`.
  - All seven independent modules (`packages/domain`, `packages/validator`, `packages/optimizer`, `packages/persistence`, `packages/backend`, `apps/web`, `infra/`) and their strict dependency boundaries match across `PROJECT_CONTEXT.md` and `ARCHITECTURE.md`.
  - JavaScript (ES Modules + JSDoc) rather than TypeScript, and AWS SDK for JavaScript v3 are consistently specified everywhere.
  - Current status is accurately reported as Milestone 1 complete (pending user review) with zero code, dependencies, tests, or AWS deployments.

### Known Issues / Open Questions for Architecture Review
- **Seat-slot occupancy rule (`HC-03`) — RESOLVED**: Non-wheelchair guests may occupy unused `WHEELCHAIR` slots (removable standard chairs at the venue) provided all `requiresWheelchair` guests' slot requirements remain satisfied (`HC-03` in `PROJECT_REQUIREMENTS.md` and `ADR-006` in `ARCHITECTURE.md`).
- **Optimization budget**: Default AWS Lambda allocation is set to `1024 MB` with a `3500 ms` solver budget (configurable up to `15000 ms`). Confirm acceptable target wait time for the async Step Functions run.
- **Multi-event guest list sharing**: Current schema scopes guests and families strictly per `eventId` (supporting different RSVPs/tables per wedding ceremony such as Sangeet vs. Reception), with bulk import planned for reuse across events. Confirm if cross-event guest import/cloning should be prioritized for `M5`/`M7`.

### Next Steps
1. Await user review and approval of the architecture across all four documents.
2. Upon approval, begin **Milestone 2**: scaffold npm workspaces (`package.json`, ESLint module-boundary rules, Vitest config) and implement `packages/domain` with unit tests.

---

## 2026-12-17 — Task 1.5: Official Winter Hacks Brief & Documentation Corrections

### Summary
Updated all four authoritative documentation files prior to the independent architecture review to incorporate the official Winter Hacks problem statement and resolve technical, terminology, and prioritization inconsistencies. No application source code, dependencies, or AWS resources were created.

### Files Updated
1. [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) — Added the **Official Winter Hacks Problem Statement** section (source: `https://www.wemakedevs.org/aws/winter`, accessed `2026-12-17`), recording the official 400-guest winter wedding challenge, suggested AWS services (Amplify, Step Functions, Lambda), event theme, and clear distinction from project design extensions; updated runtime to **Node.js 24.x LTS** (`>= 24.0.0`); standardized relationship terminology to `FRIEND` (removed `SEAT_WITH`); replaced absolute `file:///` links with relative links.
2. [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) — Updated `FR-08` to remove global optimality claims; restructured Section 7 to separate **Essential Hackathon MVP**, **Important Enhancements**, and **Optional Stretch Features**; replaced absolute `file:///` links with relative links.
3. [ARCHITECTURE.md](./ARCHITECTURE.md) — Updated Lambda runtime references from Node.js 20.x to **Node.js 24.x**; corrected `POST /api/v1/events/{eventId}/guests/bulk` to document `BatchWriteItem` limits (25 items/request, non-atomic, `UnprocessedItems` with exponential backoff retries, idempotency, and partial-failure recovery); updated Section 8.1 to remove global optimality guarantees and distinguish invalid input, proven infeasibility, search-budget exhaustion, and valid-but-potentially-suboptimal solutions; replaced absolute `file:///` links with relative links.
4. [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md) — Marked the `HC-03` wheelchair slot policy question as resolved; replaced absolute `file:///` links with relative links; appended this entry.

### Commands Executed
- `Select-String -Path *.md -Pattern "Node\.js 20|20\.x|20\.11|BatchWriteItem|SEAT_WITH|file:///"` — Located all instances of outdated runtime versions, bulk-write claims, `SEAT_WITH` terminology, and machine-specific links across the four documents.

### Tests Performed
- **None executed.** Documentation-only update; no source code or test suites exist yet.

### Unresolved Issues
- **Optimization budget** and **Multi-event guest list sharing** remain open questions from Task 1 for architecture review.

---

## 2026-12-18 — Task 2: Independent Architecture Review & Project Validation

### Summary
Independent review of all four authoritative documents against the official Winter Hacks brief and official AWS documentation. The review was interrupted once after the reading/research phase (checkpoint reported 26 issues, no files modified). After the user initialized Git and committed the baseline (`bc334c5`), all 26 issues were resolved in the documents. Documentation only: no application source code, dependencies, AWS resources or deployments were created.

### Sources Consulted
- **Official Winter Hacks page** — `https://www.wemakedevs.org/aws/winter` (fetched 2026-12-17): idea wording ("away from the draught", "those two uncles", "everyone wants the same warm tables", "a family RSVPs at the last minute"), suggested services (Amplify, Step Functions, Lambda), deliverables (repo, writeup, demo video under 3 minutes, no live demo), deadline (form closes midnight IST, Sun 20 Dec 2026), judging criteria, AWS-usage rule for prizes. The Judges and Rules sub-pages were **not** reviewed.
- **AWS documentation** (fetched 2026-12-17/18):
  - Lambda runtimes (`lambda-runtimes.html`): `nodejs24.x` supported (deprecation listed 2028-04-30); `nodejs26.x` and `nodejs22.x` also listed; `nodejs20.x` no longer listed; all supported runtimes support arm64.
  - Lambda quotas / timeout / memory (`gettingstarted-limits.html`, `configuration-timeout.html`, `configuration-memory.html`): timeout max 1 800 s for standard functions; memory 128–10 240 MB; 1 769 MB ≈ one vCPU; 6 MB sync payloads; 50 MB zipped / 250 MB unzipped packages.
  - Step Functions quotas (`service-quotas.html`): 256 KiB max input/output per task, state or execution.
  - DynamoDB `TransactWriteItems` API + quotas: up to 100 actions, 4 MB aggregate, no two actions on the same item; 400 KB item limit.
  - DynamoDB `BatchWriteItem` API: up to 25 put/delete requests, 16 MB, not atomic as a whole, `UnprocessedItems` + exponential backoff, no conditions, cannot put and delete the same item in one call.
  - DynamoDB transactions IAM (`transaction-apis-iam.html`): authorized via underlying `PutItem`/`UpdateItem`/`DeleteItem`/`GetItem`; `dynamodb:ConditionCheckItem` for `ConditionCheck`.
  - DynamoDB GSI page: GSIs support eventually consistent reads (no strongly consistent reads stated).
  - API Gateway HTTP API quotas: 30 s max integration timeout; 10 MB payload.

### Issues Reviewed and Corrections Made

**Group A — Critical architecture & data integrity**
1. *Step Functions 256 KiB limit* — workflow redesigned to pass only `{jobId, eventId, planId, outcome codes}`; tasks load from and write to DynamoDB (`ADR-008`, ARCHITECTURE §11.3, `AC-11`).
2. *Partially persisted plans* — staged persistence `STAGING → (verify count + validatePlan) → DRAFT → ACTIVE`; `STAGING`/`ABANDONED` never activatable; activation is a ≤ 5-action conditional transaction (ARCHITECTURE §5.5, `AC-08`).
3. *Non-deterministic wall-clock budget* — iteration/plateau budgets with a separate safety timeout recorded as `terminationReason = SAFETY_TIMEOUT`, `deterministic: false`; input canonicalization (`ADR-009`, `NFR-03`).
4. *Infeasibility misclassification* — new terminal statuses `INVALID_INPUT` and `NO_SOLUTION_FOUND`; `INFEASIBLE` only with a proof from `F1`–`F8` (REQUIREMENTS §4, `AC-03`).
5. *SA only checked HC-01..HC-04* — all moves checked for every touched guest; HC-05/06 preserved by construction, HC-07 by Phase 3, all seven re-checked by postcondition and by `VerifyStagedPlan` (ARCHITECTURE §8.4).
6. *DynamoDB consistency* — job SK changed to `JOB#<jobId>` (strongly consistent `GetItem` polling); GSI2 and guest/plan/job GSI keys removed; blind-write condition `attribute_not_exists(version) OR ...` removed; per-prefix snapshot queries (ARCHITECTURE §5.1–5.3, `ADR-002` revised).

**Group B — Requirements & optimization consistency**
7. *P0/P1 contradictions* — manual adjustments + locking → `P1`; incremental re-opt + `PlanDiff` summary → `P0`; visual diff → `P1`; change table in REQUIREMENTS §9.1.
8. *3-way rotation* — `P2` stretch operator everywhere.
9. *Weights summing to 90* — FULL weights now 40/25/20/15/0 = 100; score normalized by applicable weight sum for any weights (REQUIREMENTS §3.1–3.2).
10. *Adjacency not scored* — FR-07 now states table-level co-location is scored; seat adjacency is a best-effort Phase 3 ordering rule.
11. *Incoherent SP-04* — replaced by a single utilization metric (`min(1, fill/0.6)` averaged over used tables).
12. *Friend priority / CONFLICT priority* — `FRIEND` priority `1 NORMAL | 2 HIGH | 3 VERY_HIGH`; `CONFLICT.priority = null`; one relationship per pair (`IV-02`); same-family friend edges excluded from SP-02 to avoid double counting.
13. *Vague wheelchair-to-warm rule, wrong AC-2 example* — explicit checks `F1`–`F8` incl. `F5` (warm capacity including wheelchair overflow); AC-02 rewritten with four exact examples.
14. *Stale-plan detection* — event `dataVersion` bumped atomically with every seating-input change; plans record `inputDataVersion`; activation re-validates and conditions on it (`ADR-010`, `AC-09`).
15. *Plus-ones & pending reservations* — both deferred to `P2` (`OD-02`, `OD-03`); MVP adds spare-capacity warnings for pending guests.

**Group C — AWS, infrastructure & reliability**
16. *Event deletion* — `DELETING` status + async idempotent `CleanupEventFunction` (`P1`, ARCHITECTURE §5.8).
17. *Lambda memory/time* — optimizer Lambda 1 769 MB (one vCPU; solver is single-threaded), 120 s timeout, 60 s solver safety timeout; all performance numbers labelled as unverified targets.
18. *API timeout* — `ApiFunction` timeout 20 s vs 30 s HTTP API limit; p95 design target < 3 s; ADR-003/004 corrected (was "29 s").
19. *BatchWriteItem import* — create-only, deterministic IDs from `externalId`, client `importId` for idempotent resume, 25-item chunks, `UnprocessedItems` retry with exponential backoff + jitter, `207` partial-failure reporting (ARCHITECTURE §5.6–5.7, `ADR-011`, `AC-10`); endpoint renamed `POST /guests/bulk` → `POST /import`.
20. *Transaction limits & IAM* — transaction catalogue with action counts (max 52), duplicate-item rule, IAM via underlying actions + `ConditionCheckItem` (ARCHITECTURE §5.4, §11.4).
21. *Console vs CLI/SAM* — responsibility table (ARCHITECTURE §11.5).
22. *Testing & debugging* — 14-layer test plan and 8-step debugging protocol (ARCHITECTURE §13).

**Group D — Scope & documentation**
23. *Exports* — `FR-14`: CSV `P1` (client-side), PDF `P2`; not officially required.
24. *Workflow payload & failure recovery docs* — state contracts, retries, catch handler, idempotency, start-failure handling (ARCHITECTURE §11.3).
25. *Folder tree* — stray `packages/apps/` line and persistence indentation fixed; handlers renamed to the new workflow; `e2e/` added.
26. *Tooling/boundaries/links* — `.eslintrc.cjs` → `eslint.config.js` (flat config); `apps/web` may import `aws-amplify/auth` only, never `@aws-sdk/*`; all links relative.

### Additional Findings Corrected
- `wheelchairSlots > capacity` moved from a hard constraint (HC-01) to input validity (`IV-01`).
- `HC-07` now also checks `slotType` consistency with `seatNumber` and references to existing tables.
- Locked non-wheelchair guests in wheelchair seats reduce available wheelchair seats (feasibility + optimizer state).
- Official wording corrected ("draught", not "cold drafts"); official deliverables and deadline recorded (`DR-01`..`DR-03`); traceability table added.
- New `P0` requirements: `FR-15` (JSON import + deterministic 400-guest sample wedding — the demo data path) and `FR-16` (atomic batch RSVP).
- "Graviton2" removed (architecture stated only as `arm64`); runtime choice `nodejs24.x` kept (supported; `nodejs26.x` noted).
- Encryption statement simplified to default DynamoDB encryption at rest.
- Previous open questions resolved: optimization budget → iteration-based (`OD-01`, to calibrate in M4); multi-event sharing → `P2`.

### Decisions Finalized
`ADR-002` (revised, one GSI), `ADR-004` (revised workflow), `ADR-008` (staged plans, reference-only payloads), `ADR-009` (iteration budgets), `ADR-010` (`dataVersion`), `ADR-011` (deterministic create-only import); priority changes per REQUIREMENTS §9.1.

### Files Modified
- [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) — rewritten: official wording, submission/judging facts, scope by priority, workflows, stack, status, protocol additions.
- [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) — rewritten: traceability, FR-01..FR-16, HC + IV rules, scoring definitions, outcome classification, NFR-01..NFR-11, DR-01..DR-03, AC-01..AC-16, edge cases, priorities + change log, open decisions OD-01..OD-08.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — rewritten: modules/extension points, folder tree, models, DynamoDB design (keys, consistency, transactions, staged plans, batch writer, import, deletion), API, feasibility F1–F8, optimizer, re-optimizer, data flows, AWS infra (limits table, workflow, IAM, console vs CLI), testing & debugging, ADRs, milestones + delivery plan.
- [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md) — this entry appended; earlier entries left unchanged as history.

### Commands Executed
- `ls -la`, `wc -l *.md`, `wc -c *.md`, `find . -type f` — inspected repository contents (only the four documents).
- `git status`, `git log` — first run (before Git init): `fatal: not a git repository`; second run: branch `main`, clean tree, baseline commit `bc334c5 docs: establish initial project architecture`.
- `git diff --stat HEAD` — confirmed no changes before editing.
- Read-only web fetches of the official pages listed above (via a fetch sub-agent).
- `grep`-based consistency scans of the four documents (see below).

### Tests Performed
- **No application tests executed** — no source code exists.
- Documentation consistency scan only (stale-term and cross-reference checks across the four documents).

### Remaining Open Questions
`OD-01` solver budgets (calibrate in M4) · `OD-02` pending-seat reservation (P2) · `OD-03` plus-ones (P2) · `OD-04` `vipTier` usage · `OD-05` AWS region · `OD-06` hosted Git remote for repo + Amplify · `OD-07` deploy before deadline vs local demo · `OD-08` exact deadline interpretation (Rules page not reviewed). Also to confirm by tests: exactness claim of `F1`–`F5` (property tests vs brute force) and all performance targets (benchmark).

### Known Risks
- **Schedule**: submission closes midnight IST 20 Dec 2026; M2–M8 must fit in about two days. Cut order is defined in ARCHITECTURE §15.1.
- Performance targets are unmeasured estimates.

### Next Milestone
**M2 — Monorepo scaffolding & domain layer**: root `package.json` (npm workspaces), `eslint.config.js` with boundary rules, Vitest workspace, `packages/domain` (enums, models, ID helpers incl. deterministic import IDs, `IV-01`..`IV-06`, canonicalization, `generateSampleWedding({ seed })`) with unit tests — then M3 (validator) immediately after.

---

## 2026-12-18 — M2: Monorepo Scaffolding & Domain Layer

### Summary
Completed Milestone 2 by scaffolding the npm workspaces monorepo, configuring ESLint 10 flat configuration (`eslint.config.js`) with module-boundary `no-restricted-imports` rules and Vitest 5 (`vitest.config.js`), and implementing the pure JavaScript + JSDoc domain layer in `packages/domain` including `generateSampleWedding({ seed })` and 39 passing unit/fixture tests. No AWS resources, M3 validator logic, or M4 optimizer logic were implemented, and no git commits were created.

### Files Created / Modified
- **Root configuration**:
  - [.gitignore](./.gitignore) — ignores `node_modules/`, `coverage/`, `dist/`, `.aws-sam/`, `.env*`, logs, OS files.
  - [package.json](./package.json) — npm workspaces (`packages/*`, `apps/*`), Node `>=24` / npm `>=10` engines, scripts (`test`, `test:watch`, `test:domain`, `lint`, `check`).
  - [package-lock.json](./package-lock.json) — generated lockfile from `npm install`.
  - [eslint.config.js](./eslint.config.js) — ESLint flat config with `@eslint/js` recommended rules, ES2024 globals, and per-module `no-restricted-imports` rules enforcing `ARCHITECTURE.md` §2 (including allowing only `aws-amplify/auth` in `apps/web`).
  - [vitest.config.js](./vitest.config.js) — Vitest 5 `test.projects` configuration with the `domain` project active.
- **Workspace scaffolds**:
  - [packages/domain/package.json](./packages/domain/package.json) (`@shaadi/domain`, zero runtime dependencies)
  - [packages/validator/package.json](./packages/validator/package.json), [packages/validator/src/index.js](./packages/validator/src/index.js) (`@shaadi/validator`, placeholder for M3)
  - [packages/optimizer/package.json](./packages/optimizer/package.json), [packages/optimizer/src/index.js](./packages/optimizer/src/index.js) (`@shaadi/optimizer`, placeholder for M4)
  - [packages/persistence/package.json](./packages/persistence/package.json), [packages/persistence/src/index.js](./packages/persistence/src/index.js) (`@shaadi/persistence`, placeholder for M5)
  - [packages/backend/package.json](./packages/backend/package.json), [packages/backend/src/index.js](./packages/backend/src/index.js) (`@shaadi/backend`, placeholder for M5)
  - [apps/web/package.json](./apps/web/package.json), `apps/web/src/index.js` (`@shaadi/web`, placeholder for M7; replaced in M7 by [apps/web/src/main.jsx](./apps/web/src/main.jsx))
  - [infra/.gitkeep](./infra/.gitkeep), [e2e/.gitkeep](./e2e/.gitkeep)
- **`packages/domain/src/`**:
  - [enums.js](./packages/domain/src/enums.js) — deep-frozen enums, constraint/preference/violation/feasibility/explanation constants, `DOMAIN_LIMITS`, `DEFAULT_WEIGHTS`, `DEFAULT_OPTIMIZER_BUDGET`, `SAFETY_TIMEOUT_MS`, `ENUM_VALUE_SETS`.
  - [errors.js](./packages/domain/src/errors.js) — `DomainError`, `InputValidationError` (`422`), `ConflictError` (`409`), `NotFoundError` (`404`), `AuthorizationError` (`403`), `InternalInvariantError` (`500`).
  - [ids.js](./packages/domain/src/ids.js) — pure-JS FIPS 180-4 `sha256Bytes`/`sha256Hex`, `encodeCrockfordBase32`, `generateUlid`, `generateId`, deterministic `generateImportId` (`ADR-011`), `buildRelationshipId`, `parseRelationshipId`, `derivePlanIdFromJobId`, `parseEntityId`, `isValidEntityId`.
  - [models/](./packages/domain/src/models/index.js) — `weddingEvent.js`, `family.js`, `guest.js`, `relationship.js`, `table.js` (incl. `deriveSlotType`, `getTableSeatSlots`), `seatingPlan.js`, `seatAssignment.js`, `optimizationJob.js`, `importJob.js`, `historyEntry.js`.
  - [canonicalize.js](./packages/domain/src/canonicalize.js) — `compareIds`, `canonicalizeRelationship`, `canonicalizeAssignments`, `sortAssignmentsBySeat`, `canonicalizeSnapshot`.
  - [inputValidity.js](./packages/domain/src/inputValidity.js) — `IV-01`..`IV-06` validators (`validateTableInput`, `validateFamilyInput`, `validateGuestInput`, `validateRelationshipInput`, `validateLockedAssignments`, `validateWeights`, `validateBatchRsvpUpdates`, `validateEventSnapshot`).
  - [utils.js](./packages/domain/src/utils.js) — `getConfirmedGuests`, `getGuestFullName`, `groupGuestsByFamily`, `buildRelationshipIndexes`, `computeEventCapacitySummary`, `computeGuestDemandSummary`, `isPlanStale`, `isPlanActivatable`, `isTerminalJobStatus`, `getRingAdjacentSeats`.
  - [sampleData/wedding400.js](./packages/domain/src/sampleData/wedding400.js) — deterministic `generateSampleWedding({ seed })` (400 confirmed, 24 pending incl. 4-member pending families, 16 declined, 48 tables across `WARM`/`NEUTRAL`/`DRAFT_PRONE`, wheelchair + warm overlap, warm preference demand exceeding supply, conflicts and cross-family friends, post-validated with `validateEventSnapshot`).
  - [index.js](./packages/domain/src/index.js) — barrel exports.
- **`packages/domain/test/`**:
  - [enums.test.js](./packages/domain/test/enums.test.js) (5 tests)
  - [ids.test.js](./packages/domain/test/ids.test.js) (7 tests, incl. SHA-256 cross-check vs `node:crypto`)
  - [models.test.js](./packages/domain/test/models.test.js) (5 tests)
  - [inputValidity.test.js](./packages/domain/test/inputValidity.test.js) (8 tests)
  - [canonicalize.test.js](./packages/domain/test/canonicalize.test.js) (4 tests)
  - [utils.test.js](./packages/domain/test/utils.test.js) (3 tests)
  - [wedding400.test.js](./packages/domain/test/wedding400.test.js) (5 tests)
  - [fixtures/invalidAndInfeasible.js](./packages/domain/test/fixtures/invalidAndInfeasible.js) & [fixtures/fixtures.test.js](./packages/domain/test/fixtures/fixtures.test.js) (2 tests)
- **Authoritative docs updated**:
  - [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md), [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md), [ARCHITECTURE.md](./ARCHITECTURE.md), [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md).

### Dependencies Added
- Root `devDependencies` only: `eslint` (`^10.0.0` / installed `v10.17.0`), `@eslint/js`, `globals`, `vitest` (`^5.0.0` / installed `5.1.2`).
- `@shaadi/domain` has **zero runtime dependencies** and zero `node:*` imports so it runs identically in Node 24 and browsers.

### Commands Executed & Real Results
- `node -v; npm -v` → `v24.16.0`, `11.13.0`
- `npm install -D eslint @eslint/js globals vitest` → installed 119 packages, 0 vulnerabilities
- `npx vitest --version; npx eslint --version` → `vitest/5.1.2 win32-x64 node-v24.16.0`, `v10.17.0`
- `npm run check` (`npm run lint && npm test`) → exit code `0`:
  - `eslint .` → 0 errors, 0 warnings
  - `vitest run` → **8 test files passed, 39 tests passed** (`enums.test.js`, `ids.test.js`, `utils.test.js`, `models.test.js`, `canonicalize.test.js`, `inputValidity.test.js`, `fixtures.test.js`, `wedding400.test.js`)
- `npm run test:domain` → exit code `0`, 8 test files passed, 39 tests passed
- ESLint module-boundary negative checks (`npx eslint --stdin --stdin-filename ...`):
  - `packages/domain/src/__boundary_check__.js` importing `react`, `@shaadi/validator`, `node:fs` → all rejected with `no-restricted-imports` (exit code `1`)
  - `apps/web/src/__boundary_check__.js` importing `@aws-sdk/client-dynamodb`, `aws-amplify`, `aws-amplify/api` → all rejected with `no-restricted-imports` (exit code `1`); importing `aws-amplify/auth` → allowed (exit code `0`)

### Documentation Consistency Check
- Cross-checked all four documents:
  - `PROJECT_CONTEXT.md` updated to reflect M2 completion, installed tooling (`eslint`, `vitest`), working commands, and M3 as next milestone.
  - `PROJECT_REQUIREMENTS.md` updated to mark `FR-15` as `In Progress` (sample wedding generator implemented in M2; import API/UI pending M5/M7) and confirm `NFR-04` ESLint boundary rules are enforced; all requirement IDs (`FR-01`..`FR-16`, `HC-01`..`HC-07`, `IV-01`..`IV-06`, `SP-01`..`SP-05`) remain consistent and unchanged.
  - `ARCHITECTURE.md` updated to document `vitest.config.js` (replacing `vitest.workspace.js`), `.gitignore`, `packages/domain/src/utils.js`, `packages/domain/src/models/index.js`, `packages/domain/test/fixtures/invalidAndInfeasible.js`, workspace package names `@shaadi/*`, and M2 status `Completed`.
  - Relative markdown links verified across all four files (no machine-specific paths).

### Known Issues & Remaining Work
- `packages/validator`, `packages/optimizer`, `packages/persistence`, `packages/backend`, `apps/web`, `infra/`, and `e2e/` contain M2 scaffold placeholders only.
- `fast-check`, `aws-sdk-client-mock`, React Testing Library, and Playwright will be added in their respective milestones (M3–M8).
- Optimizer performance targets (`NFR-01`/`NFR-02`) remain unmeasured until M4.

### Next Milestone
**M3 — Constraint Validator** (`packages/validator`): implement `F1`–`F8` feasibility pre-checks, `HC-01`..`HC-07` constraint registry, `SP-01`..`SP-05` soft preference scorers + normalization, `validatePlan`, `validateAdjustment`, and unit + `fast-check` property tests.

---

## 2026-12-18 — M3: Constraint Validator (`packages/validator`)

### Summary
Completed Milestone 3 by implementing the complete deterministic constraint validation, feasibility pre-check (`F1`–`F8`), hard-constraint registry (`HC-01`..`HC-07`), soft-preference scoring (`SP-01`..`SP-05` with normalization), lock auditing, and manual adjustment validation in `packages/validator`, together with 31 unit and `fast-check` property tests (including brute-force oracle verification) and 400-guest timing measurements. No optimizer, backend, persistence, frontend, or AWS resources were implemented, and no git commits were created.

### Files Created / Modified
- **Root / workspace configuration**:
  - [package.json](./package.json) — added `fast-check` (`^5.0.1`) devDependency and `test:validator`, `measure:validator` scripts.
  - [package-lock.json](./package-lock.json) — updated lockfile.
  - [vitest.config.js](./vitest.config.js) — added `validator` project (`packages/validator/test/**/*.test.js`).
  - [packages/validator/package.json](./packages/validator/package.json) — added `"test": "vitest run"` script.
- **Test fixture correction (in `packages/domain/test/`)**:
  - [packages/domain/test/fixtures/invalidAndInfeasible.js](./packages/domain/test/fixtures/invalidAndInfeasible.js) — fixed `f5WarmOverflowDeficit` table `W1` capacity (`8` → `7`, keeping `wheelchairSlots: 3`) so that `F1`–`F4` pass and `F5` genuinely fails (`5 + (4 - 1) = 8 > 7`, deficit `1`). Domain runtime source in `packages/domain/src/` was not modified.
- **Validator source (`packages/validator/src/`)**:
  - [index.js](./packages/validator/src/index.js) — public API barrel exports.
  - [violations.js](./packages/validator/src/violations.js) — `makeViolation`, `sortViolations`, `violationKey`.
  - [context.js](./packages/validator/src/context.js) — `buildValidationContext` (canonical snapshot/assignments, lookup maps, `effectiveTableByGuest`).
  - [locks.js](./packages/validator/src/locks.js) — `auditLockedAssignments` (validates locked baseline assignments against RSVP, table, seat, duplicates, wheelchair/warm, and lock-vs-lock conflicts).
  - [feasibility.js](./packages/validator/src/feasibility.js) — `checkFeasibility` (`IV-*` check, lock seat accounting, `F1`–`F8`, warnings, stats) and `findGreedyConflictClique`.
  - [constraints/index.js](./packages/validator/src/constraints/index.js) + `hc01Capacity.js`..`hc07SeatSlots.js` — ordered registry `HARD_CONSTRAINTS`, `getHardConstraint`, `checkMoveAll`.
  - [preferences/index.js](./packages/validator/src/preferences/index.js) + `sp01Family.js`..`sp05Stability.js` + `normalize.js` — ordered registry `SOFT_PREFERENCES`, `resolveWeights`, `combineScores`.
  - [scorePlan.js](./packages/validator/src/scorePlan.js) — `scorePlan`.
  - [validatePlan.js](./packages/validator/src/validatePlan.js) — `validatePlan`.
  - [validateAdjustment.js](./packages/validator/src/validateAdjustment.js) — `validateAdjustment` (`MOVE`, `SWAP`, `TOGGLE_LOCK`).
- **Validator tests & measurement script (`packages/validator/`)**:
  - [test/helpers/builders.js](./packages/validator/test/helpers/builders.js)
  - [test/unit/feasibility.test.js](./packages/validator/test/unit/feasibility.test.js) (6 tests)
  - [test/unit/constraints.test.js](./packages/validator/test/unit/constraints.test.js) (7 tests)
  - [test/unit/preferences.test.js](./packages/validator/test/unit/preferences.test.js) (5 tests)
  - [test/unit/validatePlan.test.js](./packages/validator/test/unit/validatePlan.test.js) (2 tests)
  - [test/unit/validateAdjustment.test.js](./packages/validator/test/unit/validateAdjustment.test.js) (4 tests)
  - [test/unit/performance.test.js](./packages/validator/test/unit/performance.test.js) (2 tests)
  - [test/property/validator.property.test.js](./packages/validator/test/property/validator.property.test.js) (5 tests: valid-by-construction + shuffle determinism ×150 runs, 7 single-constraint mutation checks ×150 runs, weight/score bounds ×150 runs, brute-force `F1`–`F5` exactness oracle ×250 runs, brute-force `F1`–`F8` conflict soundness ×250 runs)
  - [scripts/measure-400.js](./packages/validator/scripts/measure-400.js)
- **Authoritative docs updated**:
  - [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md), [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md), [ARCHITECTURE.md](./ARCHITECTURE.md), [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md).

### Dependencies Added
- Root `devDependencies`: `fast-check` (`^5.0.1`) for property-based and brute-force oracle testing (`ARCHITECTURE.md` §13).
- `@shaadi/validator` continues to have `@shaadi/domain` (`0.1.0`) as its sole runtime dependency.

### Result & Violation Formats
- `ConstraintViolation`: `{ constraintId, code, message, guestIds, tableId, seatNumber }` sorted by `(HC-01..HC-07, code, tableId, seatNumber, guestIds)`.
- `checkFeasibility`: `{ outcome: 'FEASIBLE'|'INFEASIBLE'|'INVALID_INPUT', feasible, inputErrors, checks, blockers, warnings, stats }`.
- `validatePlan`: `{ isValid, violations, violationCounts, scoreBreakdown }`.
- `validateAdjustment`: `{ isValid, errors, violations, introducedViolations, assignments, affectedTableIds, scoreBreakdown }`.

### Commands Executed & Real Results
- `npm install -D fast-check` → added 2 packages, 0 vulnerabilities (`fast-check` `^5.0.1`).
- `npm run lint` (`eslint .`) → exit code `0`, 0 errors, 0 warnings.
- `npm test` (`vitest run`) → exit code `0`, **15 test files passed, 70 tests passed** (`domain`: 8 files / 39 tests; `validator`: 7 files / 31 tests).
- `npm run test:validator` → exit code `0`, **7 test files passed, 31 tests passed**.
- `npm run test:domain` → exit code `0`, **8 test files passed, 39 tests passed**.
- ESLint module-boundary negative check (`"import '@shaadi/optimizer';" | npx eslint --stdin --stdin-filename packages/validator/src/__boundary_check__.js`) → exit code `1` (`no-restricted-imports`).
- `npm run measure:validator` (Node `v24.16.0`, CPU `13th Gen Intel(R) Core(TM) i5-1340P`, default 400-guest sample wedding, 20 runs after 3 warmups, naive plan with 57 violations, `feasibilityOutcome: "FEASIBLE"`):
  - `checkFeasibility`: median `1.9 ms`, p95 `3.08 ms`, max `3.09 ms`
  - `validatePlan`: median `1.085 ms`, p95 `2.556 ms`, max `2.604 ms`
  - `scorePlan`: median `0.378 ms`, p95 `0.789 ms`, max `0.932 ms`
  - `validateAdjustment`: median `1.699 ms`, p95 `3.3 ms`, max `3.395 ms`

### Documentation Consistency Check
- Cross-checked all four documents:
  - `PROJECT_CONTEXT.md` updated for M3 completion, `fast-check`, scripts, and M4 as next milestone.
  - `PROJECT_REQUIREMENTS.md` reviewed: no requirement definitions, weights, or priorities changed; clarified empty-applicable score (`100`) and `ideal_f = 0` edge case (`1`); `FR-15` remains `In Progress`, all other FRs remain `Not Started`.
  - `ARCHITECTURE.md` updated for validator actual files, `checkMove` signature, deferred `delta`, `checkFeasibility`/`validatePlan`/`validateAdjustment` result contracts and full-revalidation decision, Layer 2–5 test status, and M3 `Completed`.
  - Relative markdown links verified across all four files.

### Known Issues & Limitations
- `F6`–`F8` conflict clique checks are sound but incomplete (verified with a 5-cycle graph on 2 tables returning `FEASIBLE` rather than false `INFEASIBLE`).
- Soft-preference incremental `delta(state, move)` methods depend on the optimizer's `state.js` and are deferred to M4.
- `validateAdjustment` runs full `O(G + T + C + A)` `validatePlan` rather than table-local incremental checks; measured at `1.699 ms` median on 400 guests, so optimization is unnecessary unless profiling indicates otherwise.
- `validatePlan` assumes callers provide an `IV`-valid snapshot (calling `checkFeasibility` or `validateEventSnapshot` enforces `IV-01`..`IV-06`).
- `packages/optimizer`, `packages/persistence`, `packages/backend`, `apps/web`, `infra/`, and `e2e/` remain M2 placeholders (M4 has not been started).

### Next Milestone
**M4 — Seating Optimizer** (`packages/optimizer`): implement Mulberry32 PRNG, incremental solver state and `delta` scorers, constructive + bounded repair initialization, simulated annealing (relocate, swap, family-block), seat assigner, incremental/full re-optimizer, `PlanDiff`, explanations, determinism tests, and 400-guest benchmark.

---

## 2026-12-18 — M4: Seating Optimizer (`packages/optimizer`)

### Summary
Completed Milestone 4: a deterministic, constraint-aware seating optimizer in pure JavaScript (ESM + JSDoc). It depends only on `@shaadi/domain` and `@shaadi/validator`. It includes:
- a seeded Mulberry32 PRNG;
- an immutable solver model and a separate mutable solver state with incremental `SP-01`..`SP-05` scoring;
- two-tier move legality (fast pre-screen plus the validator's constraint registry);
- most-constrained-first construction with eviction and chain repair, squeaky-wheel passes and bounded backtracking;
- simulated annealing with relocate, swap and family-block moves;
- deterministic multi-start with authoritative candidate selection;
- seat assignment, explanations and `PlanDiff`;
- `INCREMENTAL`/`FULL` re-optimization with lock audit, baseline retention and stale-baseline detection.

Every `SUCCEEDED` result passes a `validatePlan` postcondition. The optimizer test suite has 137 tests in 16 files, and the 400-guest benchmark was run locally.

Not done in M4: backend, persistence, frontend, AWS or RSVP-API work. M5 was not started, and no Git commits were created.

### Files Created / Modified
- **Root configuration**:
  - [package.json](./package.json) — added `test:optimizer` and `bench:optimizer` scripts.
  - [vitest.config.js](./vitest.config.js) — added the `optimizer` project (`packages/optimizer/test/**/*.test.js`, `testTimeout` 60 s).
- **Optimizer source** (`packages/optimizer/src/`; `index.js` replaces the M2 placeholder, all other files are new):
  - [index.js](./packages/optimizer/src/index.js) — `optimizeSeating`, `reoptimizeSeating` and the public exports.
  - [solve.js](./packages/optimizer/src/solve.js) — the pipeline, outcome classification and result contract.
  - [options.js](./packages/optimizer/src/options.js) — option resolution and validation, `DEFAULT_ANNEALING`.
  - [prng.js](./packages/optimizer/src/prng.js) — Mulberry32, `deriveRestartSeed`.
  - [model.js](./packages/optimizer/src/model.js) — the immutable index-based solver model.
  - [state.js](./packages/optimizer/src/state.js) — `SolverState`, `Move`, incremental scoring.
  - [legality.js](./packages/optimizer/src/legality.js) — `fastLegality`, `registryViolation`, `blockingConstraintCounts`.
  - [moves.js](./packages/optimizer/src/moves.js) — relocate, swap and family-block operators.
  - [constructive.js](./packages/optimizer/src/constructive.js) — MRV greedy construction, repair, backtracking.
  - [annealing.js](./packages/optimizer/src/annealing.js) — calibration, Metropolis acceptance, geometric cooling, `runAnnealing`.
  - [seatAssigner.js](./packages/optimizer/src/seatAssigner.js), [explainer.js](./packages/optimizer/src/explainer.js), [planDiff.js](./packages/optimizer/src/planDiff.js), [reoptimizer.js](./packages/optimizer/src/reoptimizer.js).
- **Optimizer tests** (`packages/optimizer/test/`), all new:
  - `helpers/`: [builders.js](./packages/optimizer/test/helpers/builders.js), [harness.js](./packages/optimizer/test/helpers/harness.js), [scenarios.js](./packages/optimizer/test/helpers/scenarios.js).
  - `unit/` (tests per file):

    | File | Tests |
    | :--- | ---: |
    | `prng` | 12 |
    | `options` | 4 |
    | `state` | 6 |
    | `legality` | 13 |
    | `moves` | 6 |
    | `incrementalScoring` | 8 |
    | `constructive` | 13 |
    | `annealing` | 15 |
    | `seatAssigner` | 8 |
    | `explainer` | 3 |
    | `planDiff` | 4 |
    | `reoptimizer` | 4 |
    | `optimizeSeating` | 17 |
    | `reoptimizeSeating` | 9 |

  - [property/optimizer.property.test.js](./packages/optimizer/test/property/optimizer.property.test.js) — 7 `fast-check` properties (150/60/400/80/120/100/100 runs).
  - [determinism.test.js](./packages/optimizer/test/determinism.test.js) — 8 tests, including a cross-process check.
  - [benchmark/wedding400.bench.js](./packages/optimizer/test/benchmark/wedding400.bench.js) — a plain Node.js benchmark script.
- **Authoritative docs**: [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md), [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md), [ARCHITECTURE.md](./ARCHITECTURE.md), [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md).
- `packages/domain` and `packages/validator` were **not** modified.

### Dependencies Added
None. `@shaadi/optimizer` depends only on `@shaadi/domain` and `@shaadi/validator` (`0.1.0`). The existing ESLint boundary rule for `packages/optimizer/**` enforces this.

### Implementation Notes and Decisions
[ARCHITECTURE.md §8–§9](./ARCHITECTURE.md) holds the full design.
- **Two-tier legality** (`HC-05`–`HC-07` attention):
  - Every annealing, repair and backtracking move passes the index-based pre-screen and is then confirmed through the registry's `checkMove` for each arriving guest.
  - `HC-05`/`HC-06` are covered by bookkeeping: the model holds only confirmed guests, and moves only permute tables.
  - `HC-07` is covered by table-level invariants and Phase 3.
  - `validatePlan` stays an independent postcondition.
- **Incremental deltas in the optimizer** (`ADR-012`): the scoring accumulators live in `state.js`, not as validator `delta` methods, so the dependency direction stays intact. During search, `SP-05` uses the table-level proxy. Candidates are always compared with the authoritative `scorePlan`.
- **`NO_SOLUTION_FOUND` diagnostics**: added `searchCompleted` (whether the backtracking explored the whole space) and a matching suggestion. The outcome stays `NO_SOLUTION_FOUND` per requirements §4 and `AC-03`; whether to report it as `INFEASIBLE` is raised as `OD-09`.
- **Explanation gap**: `AC-14` is not fully met because the domain enum has no generic tag and `SeatAssignment` has no summary field. Raised as `OD-10`; the domain was not changed.

### Calibration (`OD-01`)
Budgets were kept at their defaults: `FULL` 3 × 150 000 iterations, `INCREMENTAL` 40 000, plateau 25 000, `maxRepairSteps` 2 000. The annealing schedule was calibrated on the sample wedding with temporary scripts, which were deleted afterwards.
- **`FULL`**: 5 optimizer seeds per setting, default budget, mean final score:

  | `initialAcceptance` / `finalTemperatureRatio` | Mean final score | Notes |
  | :--- | ---: | :--- |
  | `0.3` / `0.001` (initial default) | `63.029` | Min `56.531`: no improvement over construction. Restarts mostly stopped on the plateau rule after 25 000 iterations. |
  | `0.1` / `0.001` | `73.419` | |
  | `0.05` / `0.001` | `73.418` | |
  | `0.02` / `0.001` | `73.267` | |
  | `0.05` / `0.01` | `73.632` | |
  | `0.01` / `0.01` | `73.227` | |
  | **`0.1` / `0.01`** (chosen) | **`73.792`** | Range `73.475`–`74.198`. |
  | `0.05` / `0.03` | `73.756` | |
  | `0.03` / `0.01` | `73.401` | |
  | `0.05` / `0.005` | `73.659` | |

  The grid's wall-clock times are not used. They were taken earlier in development, and timings vary with machine state: two benchmark runs with identical `FULL` results gave medians of `420.9 ms` and `290.1 ms`.
- **`INCREMENTAL` defect found and fixed**: with the first setting (`0.05` / `0.001`), annealing never improved the baseline (`bestImprovements` = 0). This happened even though improving single moves existed (18 from the `INCREMENTAL` start of one scenario). The cause: the hot start drifts away from the baseline, every drift costs `SP-05`, and the plateau rule stops the restart before it recovers.

  The grid below uses the `AC-06` scenario, 5 seeds and ratio `0.001`. It shows the mean score gain and the mean share of still-confirmed baseline guests kept at their baseline table. "Strong" baselines are `FULL` plans; the "weak" baseline is a construction-only plan.

  | `initialAcceptance` | Strong baseline | Weak baseline |
  | :--- | :--- | :--- |
  | `0.05` | `+0.000`, `100.00%` | `+0.000`, `100.00%` |
  | `0.01` | `+0.000`, `100.00%` | `+1.639`, `83.75%` |
  | `1e-3` | `+0.053`, `99.95%` | `+2.902`, `85.22%` |
  | `1e-4` | `+0.149`, `99.70%` | `+2.846`, `87.54%` |
  | **`1e-6`** (chosen) | `+0.236`, `99.75%` | `+3.059`, `88.05%` |
  | `1e-9` | `+0.267`, `99.85%` | `+3.240`, `88.35%` |

  Chosen: `1e-6`. A regression test now requires a construction-only baseline to improve (`bestImprovements > 0`, final > initial + 1).
- **Construction trap search**: 6 000 random small instances were checked against an exact oracle. Eviction repair solved 60, chain repair 2 and backtracking 7. All 177 `NO_SOLUTION_FOUND` results were truly infeasible, and none hit the node budget. There were no false `INFEASIBLE` results. Two cases from this work became regression tests:
  - an instance with a unique plan (found with search seed 173) that greedy and repair miss and backtracking finds. With `maxRepairSteps: 0` it ends as `NO_SOLUTION_FOUND` with `searchCompleted: false`.
  - the `AC-03` odd conflict cycle over two tables, which ends as `NO_SOLUTION_FOUND` with `searchCompleted: true`.

### Commands Executed & Real Results
Environment: Node `v24.16.0`, Windows 11, Intel i5-1340P (16 logical CPUs, 15.6 GiB RAM).

| Command | Exit code | Result |
| :--- | :--- | :--- |
| `npm test` (final) | `0` | **31 test files passed, 207 tests passed**: domain 8 / 39, validator 7 / 31, optimizer 16 / 137 |
| `npm run test:optimizer` | `0` | **16 files, 137 tests passed** |
| `npm run lint` (`eslint .`) | `0` | No errors, no warnings |
| Property suite alone, 6 runs with fresh `fast-check` seeds (before the `INCREMENTAL` recalibration) | `0` | 7/7 every time |
| Full suite after the recalibration, every run (3 in final verification) | `0` | Passed |
| `npm run bench:optimizer`, run 1 (before the `INCREMENTAL` recalibration) | `0` | `FULL` median `420.9 ms` / p95 `496.9 ms`; `INCREMENTAL` median `23.6 ms` / p95 `41.3 ms` with **zero** score gain (the defect above); validator `checkFeasibility` `1.58 ms`, `validatePlan` `0.68 ms`, `scorePlan` `0.33 ms` |
| `npm run bench:optimizer`, run 2 (final defaults) | `0` | Results below |

**Benchmark run 2 (final)** used the sample wedding: 440 guests (400 confirmed), 48 tables, 69 families, 141 relationships.
- **`FULL`**, 10 optimizer seeds (`20261218`, `1`–`9`), default budget:
  - solver compute: median **`290.1 ms`**, p95 **`321.9 ms`** (min `285.4`, max `321.9`), against the `NFR-01` target of `<= 5 s` on Lambda;
  - iterations per run: 424 461–450 000; accepted moves: 20 492–25 143;
  - score: initial (construction) `56.53` → final median **`73.53`** (min `73.07`, max `74.20`);
  - zero violations in every run.

  For seed `20261218`:

  | Phase | Time |
  | :--- | ---: |
  | Feasibility | `2.6 ms` |
  | Construction | `21.7 ms` |
  | Annealing | `285.0 ms` |
  | Seat assignment | `2.7 ms` |
  | Scoring | `3.7 ms` |
  | Validation | `2.0 ms` |

  | Component | Initial | Final |
  | :--- | ---: | ---: |
  | `SP-01` | `0.445` | `0.696` |
  | `SP-02` | `0.487` | `0.815` |
  | `SP-03` | `0.591` | `0.518` |
  | `SP-04` | `0.983` | `0.999` |
- **Other generated weddings** (generator seeds 1, 2, 3): all `SUCCEEDED` with zero violations:

  | Generator seed | Time | Score |
  | :--- | ---: | :--- |
  | 1 | `271.5 ms` | `56.25` → `71.93` |
  | 2 | `270.5 ms` | `56.15` → `72.58` |
  | 3 | `277.7 ms` | `57.50` → `72.59` |
- **`INCREMENTAL`, `AC-06` scenario**, 10 seeds, with each seed's `FULL` plan as the baseline (5 declines, one 4-member family confirmed, 7 locks):
  - median **`29.7 ms`**, p95 **`40.0 ms`**, against the `NFR-02` target of `<= 1.5 s`;
  - unaffected guests kept: 393–395 of 395 (**`>= 99.49%`**, `AC-06` needs `>= 90%`);
  - churn `0`–`0.0051`; diff `+4 / −5`; locks unchanged;
  - score gain `+0.02` to `+0.41`; zero violations; 26 067–40 000 iterations.
- **Validator on the final plan** (median of 20): `checkFeasibility` `0.77 ms`, `validatePlan` `0.48 ms`, `scorePlan` `0.31 ms`.
- **Memory**: peak process RSS `131.2 MiB` (the whole Node.js process); heap used sampled after runs at most `53.5 MiB`.
- **Explanations**: 397–399 of 400 assignments carry at least one tag (`AC-14` asks for 400 of 400).

These measurements are local and x64 only, not on the 1 769 MB arm64 Lambda; repeat them in M6. They supersede the M2/M3 notes that the optimizer targets were unmeasured.

### Documentation Consistency Check
- `PROJECT_CONTEXT.md`:
  - status set to M4 completed and M5 next;
  - the repository row corrected (M2 `f4f68b3` and M3 `32bd295` are committed; M4 is uncommitted);
  - test counts, local performance, and the `test:optimizer`/`bench:optimizer` commands updated. The never-created `npm run bench` placeholder was removed.
- `PROJECT_REQUIREMENTS.md`:
  - `FR-08`, `FR-10` and `FR-13` are `In Progress`;
  - `NFR-01`/`NFR-02` record local measurements, with Lambda still unverified;
  - `NFR-03` verified for the optimizer;
  - new §7.3 with optimizer-level `AC` results;
  - `OD-01` calibrated; `OD-09` and `OD-10` added.

  No requirement definitions, constraints, weights or priorities were changed.
- `ARCHITECTURE.md`:
  - §2.1 and `ADR-012` (incremental deltas in the optimizer);
  - §3 optimizer tree;
  - §8 rewritten to match the code (guarantees, budgets, Phase 1–4 algorithms, moves, legality, calibration, multi-start, scoring, measured performance, public API and result contract);
  - §9 re-optimization steps and retention reasons;
  - §13 test status and optimizer test files;
  - §15 M4 `Completed`.
- IDs, statuses, outcome names and numbers were cross-checked across the four documents, and relative links were verified.

### Known Issues & Limitations
- **`AC-14` (`P1`) not met**: 1–3 of 400 guests get no explanation tag, and there is no summary string. This needs the domain decision `OD-10`.
- **Local measurements only**: `NFR-01`/`NFR-02` are not yet measured on Lambda arm64 (M6). Local timings varied about 45% between two runs with identical results.
- **`SP-05` proxy**: during search, `SP-05` is table-level. With wheelchair-seat contention, the authoritative `SP-05` can be lower than the proxy (bounded at `>= 0.85 ×` the proxy). Final scores always come from `scorePlan`.
- **Weak baselines**: from a weak (construction-only) baseline, `INCREMENTAL` with default weights moved about 12% of still-confirmed guests to gain score (88.05% kept on average). From optimized baselines, `>= 99.49%` were kept. A higher `SP-05` weight keeps more guests in place.
- **Backtracking cost**: the fallback is budget-bounded but exponential in the worst case. Large, hard instances can end as `NO_SOLUTION_FOUND` with `searchCompleted: false`.
- **Early plateau**: `INCREMENTAL` restarts often stop on the plateau rule before 40 000 iterations (26 067–40 000 measured).
- **Safety timeout**: a `SAFETY_TIMEOUT` makes the run non-reproducible. It is reported (`deterministic: false` plus a warning) and never fired at the default budgets in the benchmark.
- **3-way rotation**: the `P2` operator was not implemented.

### Next Milestone
**M5 — Persistence & Backend** (`packages/persistence`, `packages/backend`): repositories, batch writer, transactions, staged plans (persisting `planFields` and assignments), import, services, HTTP router and the Step Functions task handlers that call `optimizeSeating`/`reoptimizeSeating`. Not started.

---

## 2026-12-18 — M4 Follow-up: `OD-09` and `OD-10` Resolved

### Summary
Resolved the two decisions that M4 left open, before M4 is committed:
- **`OD-09` (outcome semantics)**: the contract stays as it is. No behaviour change.
- **`OD-10` (missing explanation tags)**: the domain has one new generic tag, `GENERAL_PLACEMENT`. The optimizer uses it when no specific tag applies, so every assigned guest now has at least one valid explanation tag.

Feasibility, assignments, scores and existing tags are unchanged (measured, see below). M5, backend, AWS and frontend work was not started, and no Git commits were created.

### Decision `OD-09` — Outcome Semantics
- `INFEASIBLE` is reserved for infeasibility established by `F1`–`F8` before the search.
- Search exhaustion returns `NO_SOLUTION_FOUND`. `diagnostics.searchCompleted` still says whether the bounded search was exhaustive.
- Requirements §4, `AC-03` and the result API are unchanged. [solve.js](./packages/optimizer/src/solve.js) already behaved this way and was not modified.
- The brute-force property test now also checks the contract itself: every `INFEASIBLE` result has an `F1`–`F8` blocker and no search, and every `NO_SOLUTION_FOUND` result passed the pre-checks and carries `searchCompleted`.
- Recorded as `ADR-013`.

### Decision `OD-10` — Generic Explanation Tag
- **Size of the gap before the change**: 1–3 of 400 guests per `FULL` run on the sample wedding, as reported in M4. It was larger on other data: 7, 6 and 12 of 400 on generated weddings 1, 2 and 3. Two of the ten `INCREMENTAL` `AC-06` runs also left one guest without a tag.
- **Domain change**: one added value, `EXPLANATION_TAG.GENERAL_PLACEMENT`. The seven existing values, the `SeatAssignment` shape and its `[]` default are unchanged, so existing data stays valid.
- **Fallback**: `buildExplanations` adds the tag only when no specific tag applies, so it always stands alone. The text is constant: *"Seat meets all required seating rules; no more specific reason was identified."*
- **Why this text**: it must be true for every guest who gets it. Some of them had a preference that was missed, or sit where they do because of a conflict. So the text does not say that no preference or relationship applies. `BEST_AVAILABLE_SEAT`, the name proposed in M4, was dropped because it would claim optimality.
- **Not included**: the summary string that `AC-14` also requires. `OD-10` covers tags only, so `AC-14` is partly met, and the string stays open under `FR-13`.
- `OPTIMIZER_VERSION` stays `0.1.0`: no earlier build was committed or released, so no stored plan has the old output.
- Recorded as `ADR-014`.

### Files Created / Modified
- **Domain**:
  - [enums.js](./packages/domain/src/enums.js) — the new tag.
  - [seatAssignment.js](./packages/domain/src/models/seatAssignment.js) — JSDoc only.
  - Tests: [enums.test.js](./packages/domain/test/enums.test.js), [models.test.js](./packages/domain/test/models.test.js), new [explanations.property.test.js](./packages/domain/test/property/explanations.property.test.js).
- **Optimizer**:
  - [explainer.js](./packages/optimizer/src/explainer.js) — the fallback.
  - New tests: [helpers/explanations.js](./packages/optimizer/test/helpers/explanations.js) (oracle), [explanationCoverage.test.js](./packages/optimizer/test/unit/explanationCoverage.test.js).
  - Updated tests: [explainer.test.js](./packages/optimizer/test/unit/explainer.test.js), [optimizeSeating.test.js](./packages/optimizer/test/unit/optimizeSeating.test.js), [reoptimizeSeating.test.js](./packages/optimizer/test/unit/reoptimizeSeating.test.js), [optimizer.property.test.js](./packages/optimizer/test/property/optimizer.property.test.js).
  - [wedding400.bench.js](./packages/optimizer/test/benchmark/wedding400.bench.js) — prints tag coverage for every run.
- **Authoritative docs**: all four. In the M4 entry above, only the nesting of two list items was corrected.
- `packages/validator` was not modified. No dependencies were added.

### Tests Added
12 new tests: 4 in the domain (enum values, model default and copying, two `fast-check` properties) and 8 in the optimizer (1 explainer, 6 coverage, 1 property).
- **Oracle**: it derives the specific tags from the raw snapshot and the returned plan, without the solver model. The end-to-end and property tests compare every assignment with it, so the specific tags are checked as well as the fallback.
- **`FULL`**: the sample wedding and generated wedding 3, 400 of 400 guests each.
- **`INCREMENTAL`**: the `AC-06` churn scenario, guests forced to change tables, and baselines whose stored explanations are `[]`.
- **Difficult but feasible**: a plan that only backtracking finds, full tables with scarce `WARM` and wheelchair seats, and a property over random full tables with dense conflicts (150 runs).

### Testing Issue Found and Fixed
- **Symptom**: the new tests were first run against the old code, where they had to fail. Four properties failed, but only two tests were listed as failed; the errors appeared as unhandled rejections.
- **Cause**: in `fast-check` 5, `fc.assert` always returns a promise. No property test in the repository awaited it.
- **Impact**: earlier results stand. The runs of a synchronous property all execute before `fc.assert` returns, and an unhandled rejection makes Vitest exit with code `1` (confirmed with a deliberately failing property). The earlier green runs exited with `0`. Only the per-test listing was unreliable.
- **Fix**: the property tests of the optimizer and the domain now await it. The 5 property tests in `packages/validator` (M3) have the same flaw and were left for a separate change.

### Commands Executed & Real Results
Environment: Node `v24.16.0`, Windows 11, Intel i5-1340P.

| Command | Exit code | Result |
| :--- | :--- | :--- |
| `npm test` | `0` | **33 test files, 219 tests passed**: domain 9 / 43, validator 7 / 31, optimizer 17 / 145 |
| `npm run lint` | `0` | No errors, no warnings |
| `npx vitest run --project domain --project optimizer property` | `0` | 2 files, 10 property tests passed |
| Optimizer property file, 40 runs with fresh random seeds | `0` | 8 of 8 passed every time |
| `npm run bench:optimizer` | `0` | Results below |

**Nothing else changed.** The complete results of 928 optimizer runs were saved before the change and compared afterwards, with a frozen clock and temporary scripts that are not kept in the repository. The runs cover `FULL`, `INCREMENTAL`, locks, full tables with dense conflicts, `NO_SOLUTION_FOUND`, `INFEASIBLE` and `INVALID_INPUT`.
- All 23 361 assignments that already had tags kept exactly the same tags, order and text.
- The other 2 538 assignments had `[]` and now have exactly the fallback. None is left without a tag.
- Every other field is identical: outcomes, tables, seats, scores, diagnostics, diffs and search statistics.
- Two separate processes gave byte-identical output, both before and after the change.

**The tests catch the defects they target.** Eight deliberate defects were tried in a temporary copy, and all were caught. They include removing the fallback, adding it to every guest, inventing a preference, reporting an exhausted search as `INFEASIBLE`, and always setting `searchCompleted` to `true`. The same tests passed on the copy without a defect.

**Benchmark** (default budgets, local machine, not Lambda):

| Runs | Median / p95 | Scores | Tagged | Fallback per run |
| :--- | :--- | :--- | :--- | :--- |
| `FULL`, sample wedding, 10 seeds | `282.0 ms` / `315.8 ms` | Same as M4 for every seed | 400 of 400 | 1–3 |
| `FULL`, generated weddings 1–3 | `271.8`–`274.6 ms` each | Same as M4 | 400 of 400 | 7, 6, 12 |
| `INCREMENTAL`, `AC-06`, 10 seeds | `28.3 ms` / `43.2 ms` | Same as M4 for every seed | 399 of 399 | 0–1 |

Every run had zero hard-constraint violations.

### Documentation Consistency Check
- `PROJECT_CONTEXT.md`: status, test counts, and both decisions under "Honest outcomes".
- `PROJECT_REQUIREMENTS.md`: `OD-09` and `OD-10` marked as resolved; a note on `OD-09` below the §4 table; `FR-13` status; `AC-03` and `AC-14` results in §7.3. No requirement, acceptance criterion, constraint, weight or priority was changed.
- `ARCHITECTURE.md`: folder tree, §4.1 (`EXPLANATION_TAG` was missing there), §4.3, §8.1, §8.3, §8.6, §8.9, §13, and new `ADR-013` and `ADR-014`.
- IDs, outcome names, tag names and test counts were cross-checked across the four documents, and relative links were verified.

### Known Issues & Limitations
- **`AC-14` (`P1`) is only partly met**: the summary string does not exist yet (`FR-13`).
- **The fallback is general by design**: it does not say which preference was missed or which conflict shaped the placement.
- **Validator property tests (M3)** still do not await `fc.assert`. A failing property would fail `npm test`, but be listed as an unhandled error instead of a failed test.
- The other M4 limitations above still apply.

### Next Milestone
**M5 — Persistence & Backend**. Not started.

---

## 2026-12-18 — M4 Finalization: `AC-14` Met, Property Tests and Validator Audited

### Summary
Closed the three quality issues that were open before M4 is committed:
- **`AC-14`**: every assignment of a successful optimization now has a one-sentence summary next to its tags. `AC-14` is met at optimizer level. Storing the summary (M5) and showing it (M7) are pending.
- **`fast-check` assertions**: all 18 `fc.assert` calls in the repository are awaited, and ESLint now rejects calls that are not.
- **The five M3 validator tests**: the flaw was in the tests, not in the validator's rules. All `HC-01`..`HC-07`, `SP-01`..`SP-05` and `F1`–`F8` results matched independent oracles. The audit also found two small defects in how the domain sorts malformed assignments. Both are fixed.

Assignments, scores, feasibility results and outcomes are unchanged (measured, see below). M5 was not started, and no Git commits were created.

### `AC-14` — Explanation Summary
- **Criterion**: "every optimizer-produced assignment has `>= 1` explanation tag and a summary string." The tags were complete since the M4 follow-up; the summary was missing.
- **Contract**: each assignment of a `SUCCEEDED` result has the extra field `explanationSummary`, a sentence that is never empty. The public type is `ExplainedSeatAssignment` in [index.js](./packages/optimizer/src/index.js).
- **Content**: every reason is written once, as a clause. A tag's `message` is its clause as a sentence. The summary is all clauses of the guest, in tag order, joined with `; `. So it cannot claim a reason that has no tag. The tag messages did not change.
- **Fallback**: a guest with no specific reason has the `GENERAL_PLACEMENT` tag alone, and the summary equals its message: *"Seat meets all required seating rules; no more specific reason was identified."*
- **Examples** from the sample wedding:
  - *"Seated with 2 of 2 other Rao Family members; seated in the preferred WARM zone."*
  - *"Requires warm seating; placed at WARM table Table 05; seated with 2 of 3 other Dhillon Family members; kept at the same table and seat as the previous plan."*
- **Unchanged**: the domain's `SeatAssignment` and `createSeatAssignment`. Only the selected plan is explained, after the search, so the summary cannot influence it. `OPTIMIZER_VERSION` stays `0.1.0`, because no earlier build was committed or released.
- Recorded as `ADR-015`.

### `fast-check` 5 Assertions
In `fast-check` 5, `fc.assert` returns a promise, even for synchronous properties. Every file of the repository was searched for it; all calls are in four test files.

| Package | Calls at the start | Not awaited | Calls now | Not awaited now |
| :--- | :--- | :--- | :--- | :--- |
| `domain` | 2 | 0 | 2 | 0 |
| `validator` | 5 | **5** | 8 | 0 |
| `optimizer` | 8 | 0 | 8 | 0 |
| **Total** | **15** | **5** | **18** | **0** |

- The calls in `domain` and `optimizer` had been corrected in the M4 follow-up. No helper returns an assertion promise.
- No property was removed or weakened, and no run count was reduced.
- **New guard**: [eslint.config.js](./eslint.config.js) rejects `fc.assert`, `fc.sample` and `fc.statistics` without `await`, and any import of `fast-check` other than `import * as fc`. On the original M3 file it reports exactly the five calls.
- **A failing property fails the test command**: a temporary failing property in each package made `npm test` exit with `1` and listed all three tests as failed (243 others passed). The same property without `await` was listed as passed, with one unhandled error, and ESLint rejected it. The temporary files were removed.

### Validator Audit: the Five Property Tests
**Cause**: none of the five tests in [validator.property.test.js](./packages/validator/test/property/validator.property.test.js) awaited `fc.assert`. Each test ended before its result was read, so it was listed as passed whatever the property found. To reproduce this, one defect per test was injected into the validator (in memory only).

| # | Expected invariant | Injected defect | Original tests | Tests now |
| :--- | :--- | :--- | :--- | :--- |
| 1 | A valid plan has no violations, and the same result in any input order. | `HC-07` rejects the last seat of a table | 5 of 5 "passed", 2 unhandled errors | 1 and 2 fail |
| 2 | Breaking one rule is reported with the code of that rule. | `HC-04` accepts `NEUTRAL` tables | 5 of 5 "passed", 1 unhandled error | 2 fails |
| 3 | The total is in `0..100`; every component is in `0..1` or `null`. | `SP-04` is not capped at 1 | 5 of 5 "passed", 1 unhandled error | 3 fails |
| 4 | Without conflicts, `F1`–`F5` accept exactly the instances that brute force can seat. | `F5` ignores the wheelchair overflow | 5 of 5 "passed"; in one of two runs no error at all and exit code `0` | The new exhaustive test fails |
| 5 | `INFEASIBLE` is never reported when brute force finds a plan. | The clique search accepts guests who do not all conflict | 5 of 5 "passed", 1 unhandled error | 5 fails |

- **All five are problems of the test harness.** With the `await` added and no defect injected, all five properties hold, so the validator's rules needed no correction.
- **A second weakness: two tests could hardly fail.**
  - Test 4 uses 250 random instances. An ignored `F5` shows in only 46% of such runs, `F2` in 85%, `F4` in 97% and `F1` in 99.9%.
  - Test 3 never scored a friend link (`SP-02`), and its baseline was always the plan itself (`SP-05`).
- **Fixes**:
  - All five tests await their assertion. Names, assertions and run counts are the same.
  - Test 3 now also generates friend links and baselines that differ from the plan. It fails if any component was only ever `null`, 0 or 1.
  - A new test compares `F1`–`F5` with brute force on all 23 940 conflict-free instances of at most 2 tables with up to 3 seats and at most 5 guests (about 0.3 s). This confirms the exactness claim of [ARCHITECTURE.md §7.1](./ARCHITECTURE.md#71-checkfeasibility--sound-necessary-conditions).
  - **Regression tests**: the five properties also run on 17 deliberately broken validators, and each of them must be rejected with a failed assertion.
  - Two new properties compare arbitrary plans and arbitrary locks with independent oracles ([oracles.js](./packages/validator/test/helpers/oracles.js)), written from the definitions in the requirements. They found no error in the rules.
- **Larger checks with temporary scripts**:
  - 960 000 random cases (4 seeds) against the oracles: no wrong violation, score, feasibility result, lock decision or adjustment. Only the second defect below showed up.
  - 62 single-rule defects, injected one at a time: the original tests noticed 41 of them (2 only as unhandled errors), the new tests notice all 62. Before, the package had no direct test of the lock audit (`auditLockedAssignments`), and several parts of `HC-07` were unprotected.

### Defects Found and Fixed
Both are in [canonicalize.js](./packages/domain/src/canonicalize.js), which the validator and the optimizer use to sort assignments. Valid plans were never affected. `packages/validator/src` was not modified, so no constraint and no feasibility check is weaker.
1. **A `null` entry crashed the sort** (`TypeError`). In the plan, `validatePlan` reported such an entry correctly as `HC-07 UNKNOWN_REFERENCE`. In a baseline, it crashed `validatePlan`, `scorePlan`, `optimizeSeating` and `reoptimizeSeating`; in the plan, it crashed `validateAdjustment`. Now it is reported in a plan and ignored in a baseline, like any other entry without IDs.
2. **Input order showed for malformed duplicates** (`NFR-03`). If a plan contained a guest twice at the same table, with different invalid seat numbers (such as `0` and `null`) or wrong slot types, the order and texts of the violations depended on the input order. With different locks, so did the `assignments` that `validateAdjustment` returns. Validity, violation counts and scores were not affected. A last sort key now fixes the order.

### Files Created / Modified
- **Domain**: [canonicalize.js](./packages/domain/src/canonicalize.js); tests [canonicalize.test.js](./packages/domain/test/canonicalize.test.js), [explanations.property.test.js](./packages/domain/test/property/explanations.property.test.js).
- **Validator** (tests only):
  - New: [oracles.js](./packages/validator/test/helpers/oracles.js), [arbitraryPlans.property.test.js](./packages/validator/test/property/arbitraryPlans.property.test.js).
  - Updated: [validator.property.test.js](./packages/validator/test/property/validator.property.test.js), [constraints.test.js](./packages/validator/test/unit/constraints.test.js), [validateAdjustment.test.js](./packages/validator/test/unit/validateAdjustment.test.js), [validatePlan.test.js](./packages/validator/test/unit/validatePlan.test.js).
- **Optimizer**:
  - Source: [explainer.js](./packages/optimizer/src/explainer.js), [solve.js](./packages/optimizer/src/solve.js), [index.js](./packages/optimizer/src/index.js) (JSDoc contract).
  - Tests: [helpers/explanations.js](./packages/optimizer/test/helpers/explanations.js) (the oracle now checks every text), [explainer.test.js](./packages/optimizer/test/unit/explainer.test.js), [explanationCoverage.test.js](./packages/optimizer/test/unit/explanationCoverage.test.js).
  - [wedding400.bench.js](./packages/optimizer/test/benchmark/wedding400.bench.js) — counts assignments without a summary.
- **Tooling**: [eslint.config.js](./eslint.config.js).
- **Authoritative docs**: all four. No dependencies were added.

### Tests Added
29 new tests: 1 in the domain, 23 in the validator (17 broken validators, 1 exhaustive, 2 properties, 3 unit tests) and 5 in the optimizer. No test was removed.
- The optimizer's end-to-end, coverage and property tests compare every tag, message and summary word for word with an oracle that uses only the snapshot and the returned plan.
- They cover `FULL` and `INCREMENTAL`, the sample wedding, generated weddings 1–3 before and after RSVP changes, a plan that only backtracking finds, and full tables with scarce `WARM` and wheelchair seats.

### Commands Executed & Real Results
Environment: Node `v24.16.0`, Windows 11, Intel i5-1340P.

| Command | Exit code | Result |
| :--- | :--- | :--- |
| `npm test`, before any change | `0` | 33 test files, 219 tests passed |
| `npm test`, final (module cache cleared first) | `0` | **34 test files, 248 tests passed**: domain 9 / 44, validator 8 / 54, optimizer 17 / 150 |
| `npm run test:domain`, `test:validator`, `test:optimizer` | `0` | The same counts per package |
| `npm run lint` | `0` | No errors, no warnings |
| `npx vitest run property` | `0` | 4 files, 35 tests passed (domain 2, validator 25, optimizer 8) |
| Property tests, repeated with fresh random seeds | `0` | Passed every time: domain 40 runs, validator 60, optimizer 40 |
| `npm run bench:optimizer` | `0` | Results below |

**Nothing else changed.** 928 complete optimizer results saved before this task were compared with the new ones (frozen clock, temporary scripts). They cover `FULL`, `INCREMENTAL`, locks, full tables with dense conflicts, `NO_SOLUTION_FOUND`, `INFEASIBLE` and `INVALID_INPUT`.
- The new field is the only difference. All 25 899 assignments have a summary that matches their tags. The longest has 256 characters.
- Two separate processes gave byte-identical output.
- 16 deliberate defects in the summary (missing, only the first reason, wrong order, wrong guest, wrong counts, a claimed best seat, …) were all caught by the tests.

**Benchmark** (default budgets, local machine, not Lambda). Iterations, accepted moves, scores, kept guests and diffs are identical in all 23 runs. Times vary from run to run on this laptop.

| | M4 | M4 follow-up | Now |
| :--- | :--- | :--- | :--- |
| `FULL`, 10 seeds: final score | median `73.53` (`73.07`–`74.20`) | Same for every seed | Same for every seed |
| `FULL`, generated weddings 1–3: final score | `71.93`, `72.58`, `72.59` | Same | Same |
| `INCREMENTAL`, `AC-06`, 10 seeds: final score | `81.64`–`82.65` | Same for every seed | Same for every seed |
| `FULL` compute, median / p95 | `290.1` / `321.9 ms` | `282.0` / `315.8 ms` | `276.2` / `314.9 ms` |
| `INCREMENTAL` compute, median / p95 | `29.7` / `40.0 ms` | `28.3` / `43.2 ms` | `28.8` / `38.7 ms` |
| Unaffected guests kept (`AC-06`) | `>= 99.49%` | `>= 99.49%` | `>= 99.49%` |
| Hard-constraint violations | 0 | 0 | 0 |
| Assignments without a tag / a summary | 1–3 per `FULL` run / all | 0 / all | **0 / 0** |

Peak process RSS was `135.2 MiB` (M4: `131.2 MiB`).

### Documentation Consistency Check
- `PROJECT_CONTEXT.md`: status, repository state, test counts, and the lint guard under quality tooling.
- `PROJECT_REQUIREMENTS.md`: status of `FR-13`, the `AC-14` result in §7.3, notes on `NFR-03` and `OD-10`. No requirement, acceptance criterion, constraint, weight or priority was changed.
- `ARCHITECTURE.md`: folder tree; §4.3 and §5.5 (what M5 must store); §7.1 (`F1`–`F5` exactness confirmed); §7.2 (malformed entries); §7.3 (outdated explanations); §8.6 and §8.9 (summary contract); §13; new `ADR-015`.
- IDs, field names, test counts and benchmark numbers were cross-checked across the four documents, and relative links were verified.

### Known Issues & Limitations
- **`FR-13` is still in progress**: the explanations UI (M7) does not exist. M5 must copy `explanationSummary` when it stores a plan, because `createSeatAssignment` drops it.
- **Outdated explanations after a manual adjustment** (noticed in this task, present since M3): `validateAdjustment` returns the old tags and texts. They can be wrong for the guests who moved, and for their family and friends at those tables. The service that stores an adjustment (`FR-11`) must clear or rebuild them.
- **Long summaries**: a guest with many reasons gets a long sentence (up to 247 characters on the sample wedding).
- **The fallback is general by design**: it does not say which preference was missed or which conflict shaped the placement.
- The other M4 limitations above still apply, including local timings only (Lambda in M6).

### Next Milestone
**M5 — Persistence & Backend**. Not started.

---

## 2026-12-18 — M5: Persistence & Backend (`packages/persistence`, `packages/backend`)

### Summary
Completed Milestone 5. A planner's whole workflow now runs through the HTTP API: create an event, add or import guests, tables and relationships, check the feasibility, compute, store, verify and activate a plan, change RSVPs at the last minute, re-optimize incrementally, adjust by hand, and read the history. The optimizer and the validator are used as they are.

**What M5 does not prove**: nothing has run on AWS, and the DynamoDB adapter has not run against DynamoDB or DynamoDB Local. It was tested with the real AWS SDK client against test doubles. M6, M7 and the deployment were not started, no AWS resources exist, and no Git commits were created.

### Implementation
[ARCHITECTURE.md §5, §6, §10 and §11.3](./ARCHITECTURE.md#5-amazon-dynamodb-single-table-schema) hold the full design.
- **Persistence**:
  - Repositories for events, families, guests, relationships, tables, plans with their assignments, jobs, imports and history.
  - They are written once on a small table port with two adapters, DynamoDB and memory (`ADR-017`). The table in memory is for tests and local development and stores nothing permanently.
  - Transactions with guards, batch writer with retries, staged plans (`STAGING → DRAFT → ACTIVE`), conditions on `version` and `dataVersion`.
- **Backend**:
  - 46 routes behind one router in the format of API Gateway HTTP APIs, thin handlers, one service per area.
  - The five workflow tasks of the future Step Functions state machine, and the cleanup of deleted events.
  - Authorization by verified JWT claims and event ownership. Cognito itself follows in M6.
- **Explanations** (`FR-13`): tags and summary are stored with every seat. After a manual adjustment they are rebuilt for everybody at the affected tables, with the optimizer's new `explainAssignments`. This closes the M4 limitation about outdated explanations.
- **Local workflow**: `npm run dev:backend` runs everything in one process. A runner with the transitions of the state machine replaces Step Functions.

### Decisions
- `ADR-016`: three additions to the domain (`SeatAssignment.explanationSummary`, `Relationship.version`/`updatedAt`, `ImportJob.documentHash`).
- `ADR-017`: one set of repositories on a table port with two adapters, instead of separate in-memory repositories.
- `ADR-018`: a stale or archived plan is activated only with an explicit flag. `AC-09` did not say what happens to a stale plan that is still valid.
- No requirement, hard constraint, weight, outcome or acceptance criterion was changed.

### Final Phase: Reproducible IDs, Lint Boundary, Scripts
- **Test IDs**: backend tests had random IDs, so the seating differed from run to run. `createTestBackend` now injects the production ID generator with a fixed time and a counter, one per backend. Production still uses the clock and `crypto.getRandomValues`. The property test draws the seed of its IDs from `fast-check`, so it keeps its variety. New tests show that two backends give identical data and share nothing, and that IDs stay random without the injected generator.
- **ESLint**: deployed source folders can no longer import development packages, `test/`, `scripts/`, `fixtures/`, `src/local/` or (in the backend) the table in memory, neither with `import` nor with `import()`. The existing module boundaries are the same. A test checks what must be refused and what must stay allowed; it also compares the imports of every package with its `package.json`.
- **Local server**: started with the documented commands, without and with sample data (results below). Found and fixed: with `PORT=0` the server printed port 0 instead of the real one.
- **Scripts**: [dev-server.js](./packages/backend/scripts/dev-server.js), [smoke.js](./packages/backend/scripts/smoke.js), [measure-400.js](./packages/backend/scripts/measure-400.js).

### Defects Found and Fixed During M5
1. **In-memory transactions were not all-or-nothing** when an action failed although all conditions held. The results are now computed before the first one is stored.
2. **A successful change could be reported as an error.** Found by fault injection: the RSVP batch and the plan activation read data again after their transaction. If that read failed, the client got `500` although the change was saved. Everything is now read before the write; contract and fault tests cover it.
3. **A resumed import did not raise `dataVersion`**, so a plan computed in between could have looked fresh. Resuming is now a transaction of its own.
4. **The router accepted empty path segments** (`/events//guests`).

Tests that depended on one particular seating, or used a wrong field name, were corrected. No assertion was weakened and no test was removed or skipped.

### Files Created / Modified
- **Root**: [package.json](./package.json) (scripts, `aws-sdk-client-mock`), `package-lock.json`, [eslint.config.js](./eslint.config.js), [vitest.config.js](./vitest.config.js) (projects `persistence`, `backend`, optional `dynamodb-local`), new [.env.example](./.env.example).
- **Domain**: [importJob.js](./packages/domain/src/models/importJob.js), [relationship.js](./packages/domain/src/models/relationship.js), [seatAssignment.js](./packages/domain/src/models/seatAssignment.js) (`ADR-016`); tests [models.test.js](./packages/domain/test/models.test.js), [explanations.property.test.js](./packages/domain/test/property/explanations.property.test.js).
- **Optimizer**: new [explainPlan.js](./packages/optimizer/src/explainPlan.js) and [its tests](./packages/optimizer/test/unit/explainPlan.test.js); small changes in [explainer.js](./packages/optimizer/src/explainer.js), [solve.js](./packages/optimizer/src/solve.js), [index.js](./packages/optimizer/src/index.js), [explanationCoverage.test.js](./packages/optimizer/test/unit/explanationCoverage.test.js). The search was not touched.
- **Validator**: not modified.
- **Persistence**: [src/](./packages/persistence/src/index.js) (all files except the former placeholder `index.js` are new), `package.json`, and the whole `test/` folder.
- **Backend**: [src/](./packages/backend/src/index.js) (the same), `scripts/`, and the whole `test/` folder.
- **Authoritative docs**: all four.

Deviation from the planned folder tree: the five workflow handlers share one file, [taskHandlers.js](./packages/backend/src/handlers/stepFunctions/taskHandlers.js), because they differ only in the task they call.

### Dependencies Added
- `@shaadi/persistence`: `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` (`^3.1193.0`).
- Root `devDependencies`: `aws-sdk-client-mock` (`^4.1.0`).
- The clients for Step Functions and Lambda belong to M6 and were not installed.

### Root Scripts Added
`test:persistence`, `test:backend`, `test:dynamodb-local`, `dev:backend`, `smoke:backend`, `measure:backend`. [PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#7-setup-instructions-m2) explains them.

### Commands Executed & Real Results
Environment: Node `v24.16.0`, Windows 11, Intel i5-1340P. The timed commands ran one after the other with nothing else running.

| Command | Exit code | Result |
| :--- | :--- | :--- |
| `npm test` | `0` | **63 test files, 890 tests passed**, none failed or skipped: domain 9 / 47, validator 8 / 54, optimizer 18 / 158, persistence 7 / 269, backend 21 / 362 |
| `npm run lint` | `0` | No errors, no warnings |
| `npm run test:persistence`, `npm run test:backend` | `0` | The same counts per package |
| `npm run smoke:backend` | `0` | 25 of 25 steps passed |
| The smoke test with two wrong expectations (temporary copy) | `1` | Both reported as `FAIL` |
| `npm run measure:backend` | `0` | Results below |
| `npm run bench:optimizer` | `0` | Results below |
| `npm run test:dynamodb-local` without an endpoint | `1` | Intended: no such project, so it cannot pass without a test |
| Backend tests, 10 complete runs with random IDs (before the final phase) | `0` | 325 of 325 passed every time |
| 1 500 random request sequences (before the final phase) | `0` | Passed |
| 928 optimizer results compared with M4 (frozen clock) | `0` | No difference |

**Local server**:

| | `npm run dev:backend` | `npm run dev:backend -- --sample` |
| :--- | :--- | :--- |
| Start | Prints address and sign-in token | Also prints the path of the sample event |
| `GET /health` | `200 {"status":"ok"}` | `200 {"status":"ok"}` |
| Without a token | `401 UNAUTHENTICATED` | — |
| Data | `GET /events` is empty; creating an event works | 440 guests (400 confirmed), 48 tables, active plan with 400 seats, feasibility `FEASIBLE` |

With `NODE_ENV=production` it refuses to start. If the port is taken, it ends with `EADDRINUSE`. The second server ran on port 3002 (`PORT=3002`). No database was used, so no existing data could be affected.

**Backend, 400-guest sample wedding** (`npm run measure:backend`, 20 rounds after 3 warm-up rounds, **table in memory, one process: no network, DynamoDB, Lambda or Step Functions**). The complete table is in [ARCHITECTURE.md §10.4](./ARCHITECTURE.md#104-backend-performance-with-400-guests-measured-in-m5-local).

| Operation | Median | p95 |
| :--- | ---: | ---: |
| Create an event | `0.26 ms` | `0.38 ms` |
| Import the sample wedding | `19.78 ms` | `35.83 ms` |
| Load the snapshot | `3.03 ms` | `7.08 ms` |
| Create a guest / a table | `0.45` / `0.17 ms` | `0.72` / `0.33 ms` |
| `FULL` job (solver alone) | `409.01 ms` (`387.28`) | `502.16 ms` (`475.63`) |
| Store a plan with its seats | `2.84 ms` | `6.17 ms` |
| Read a plan with 400 seats | `3.98 ms` | `6.04 ms` |
| RSVP batch, 9 guests | `2.52 ms` | `4.09 ms` |
| `INCREMENTAL` job (solver alone) | `60.54 ms` (`31.60`) | `81.26 ms` (`48.96`) |
| Swap two guests / lock a seat | `16.07` / `16.56 ms` | `25.04` / `25.99 ms` |
| Validate / activate a plan | `7.06` / `8.24 ms` | `11.36` / `15.91 ms` |

Every plan was complete and valid. `FULL` score: median `73.54` (`73.11`–`74.67`). At least `98.99%` of the unaffected guests kept their table in every round (`AC-06` asks for 90%).

**Optimizer benchmark**: scores, iterations and kept guests are identical to M4 for every seed, with zero violations. `FULL` median `382.1 ms` / p95 `404.6 ms`; `INCREMENTAL` median `32.7 ms` / p95 `73.0 ms`. These are slower than in M4 (`276.2` / `28.8 ms` medians in its last run). To find out why, the committed M4 code and the current code ran in turn, three times each: `FULL` medians `371.5`, `392.9`, `349.7 ms` for M4 and `429.5`, `392.3`, `393.4 ms` for M5. So the M4 code was also much slower than in its own run, and the search code is unchanged. A small additional slowdown cannot be ruled out from three pairs with this much variation.

### Documentation Consistency Check
- `PROJECT_CONTEXT.md`: status, dependencies, test counts, performance, commands, and new sections on the local backend, its settings and API testing.
- `PROJECT_REQUIREMENTS.md`: statuses of the functional requirements; measurements and status notes for `NFR-01`, `NFR-02`, `NFR-04`, `NFR-05`, `NFR-06`, `NFR-09`, `NFR-10`; new §7.4 with the `AC` results at backend level; three clarified edge cases in §8.
- `ARCHITECTURE.md`: §2.1, new §2.2, §3, §4.3, §5, §6 (contracts, error codes, new §6.3), §7.3, §8.6, §8.8, §8.9, §9, §10 (new §10.4), §11.3, §11.4, §12, §13 (new §13.2 and §13.3), `ADR-016`..`ADR-018`, §15.
- IDs, routes, error codes, limits, counts and measurements were compared with the source code and the command output, and relative links were verified. The earlier log entries were not changed.

### Known Issues & Limitations
- **DynamoDB is not verified.** The fake endpoint was written from the documentation, like the adapter, so both could share a wrong assumption. Running `npm run test:dynamodb-local` before the M6 deployment is the most important open check. It was not possible in this session because DynamoDB Local was not available.
- **Local times only**: they contain no service latency. Imports and staged plans write their batches one after the other (29 and 16 requests), which will take longer on DynamoDB.
- **Not atomic by design**: imports and the staging of a plan. Both are repeatable, and unfinished plans are never visible. Two identical import requests at the same moment can give one of them a `409`.
- **Lost answers**: if DynamoDB carries out a single conditional write but its answer gets lost, the SDK repeats it, and the client can get `409` although the change was saved. Reloading shows the saved state.
- **Limits of records per event** are checked before the write, not inside the transaction. Simultaneous requests can exceed them slightly.
- **Explanations of older plans**: they describe the data from which the plan was computed. "Kept at the same table as the previous plan" refers to the previous plan as it was then, also if that plan is adjusted later.
- **Status filter of the plan list** works within a page, so a page can have fewer plans than `limit`.
- **Local server**: it does not answer other requests while the optimizer computes (about 0.4 s). After guests of the sample wedding were deleted, loading the sample again returns the earlier result, unless another `importId` is given.
- **`FR-01`..`FR-16` have no UI yet**, and no requirement is complete from the planner's point of view before M7.

### Deferred
- **M6**: Lambda entry points, SAM template, state machine definition (with `PartialWriteError` in its retry list), Cognito, IAM, CloudWatch, Amplify, deployment, DynamoDB verification, timings on Lambda.
- **M7**: the React application, with the confirmation for stale plans (`ADR-018`), explanations and history views, CSV import and export.
- **P2**: deleting abandoned plans automatically.

### Next Milestone
**M6 — AWS infrastructure**. Not started. The submission closes at midnight IST on 20 Dec 2026, so M6 and M7 should start at once; the cut order is in [ARCHITECTURE.md §15.1](./ARCHITECTURE.md#151-hackathon-delivery-plan).

---

## 2026-12-18 — M5 Final Checkpoint Before M6

### Summary
Audited the repository and the four documents before M5 is committed. The M5 implementation matches its documentation. No source code, test or script was changed. M6 and M7 were not started, no AWS resources exist, and nothing was committed or pushed.

### Decisions (project owner)
- **`ADR-018` is confirmed**: a stale plan that is still valid is activated only with `acceptStale: true`.
- **The DynamoDB adapter is verified in M6**, against the actual DynamoDB service on a temporary development table. Docker, Java and DynamoDB Local are not installed. This replaces the recommendation in the M5 entry above to run `npm run test:dynamodb-local` first. Details, including what the test entry point still needs, are in [ARCHITECTURE.md §13.4](./ARCHITECTURE.md#134-dynamodb-verification-in-m6).

### Checked in the Source
- The 46 routes in `packages/backend/src/handlers/http/routes/` are the 46 routes of ARCHITECTURE §6.2.
- The workflow tasks call the optimizer, stage, verify and finalize; tags and summaries are stored with the seats and rebuilt after adjustments; the activation checks run in the order of ARCHITECTURE §5.5.
- No credentials were found in tracked or new files; the matches of the search are dummy values in tests. [.env.example](./.env.example) has example values only. Nothing is staged.
- `infra/` has only its placeholder, so there is no deployment configuration to check yet.

### Corrections
- [.gitignore](./.gitignore): only `.env` and `.env.local` were ignored. Files such as `.env.production` could have been committed. Now every `.env.*` except `.env.example` is ignored.
- `ARCHITECTURE.md` §11.2 gave at most 52 actions per transaction. It is 99 since M5 (deleting a guest or a family, §5.4).
- `PROJECT_CONTEXT.md`, `PROJECT_REQUIREMENTS.md` and `ARCHITECTURE.md`: DynamoDB Local is no longer part of the plan. No requirement was changed.

### Commands Executed & Real Results
- `npm run smoke:backend` → exit code `0`, 25 of 25 steps passed. It starts the local server without and with sample data.
- `git diff --check` → exit code `0`.
- `npm test` and `npm run lint` were not repeated, because no code changed since the results in the M5 entry (890 tests passed, lint clean).

### Next Milestone
**M6 — AWS infrastructure**, starting with the DynamoDB verification. Not started.

---

## 2026-12-18 — M6: AWS Infrastructure, Local Part

### Summary
Everything that M6 needs in the repository is implemented and tested locally: the Lambda entry points, the SAM template, the state machine, the deployment identity, and the scripts that deploy and test in AWS. **Nothing was deployed, and nothing is verified on AWS.** The only AWS session on the development computer belongs to the root user of the account. The project owner decided that the root user must not deploy, so the work stopped before the first change in the cloud. M6 is **not complete**. M7 was not started, and nothing was committed or pushed.

| Level | Status |
| :--- | :--- |
| Implemented locally | Entry points, template, workflow definition, identity stack, build, deployment and test scripts |
| Tested locally | All of it, as far as possible without AWS: `npm test`, lint, local smoke test, `sam validate`, `sam build` |
| Deployed to AWS | Nothing |
| Verified against AWS services | Only the IAM policies, by IAM Access Analyzer, and the syntax of the identity template, by CloudFormation. Both calls only read. |

### AWS Tooling and Identity
- AWS CLI `2.44.3`, SAM CLI `1.175.0`; region `ap-south-1` (`OD-05` resolved).
- The session came from `aws login` and is the **root user**. The root user has MFA and no access keys.
- Read-only inventory of `ap-south-1`: no stacks, tables, functions, APIs, user pools or state machines; no IAM users. The Lambda concurrency limit of the account is 10.

### Implementation
- **Lambda entry points** (`packages/backend/src/aws`): `api.js`, `workflow.js` (five handlers) and `cleanup.js` connect the existing `createApi`, `createWorkflowTasks` and `createEventCleanup` with DynamoDB, Step Functions and Lambda. No service, route or optimizer code was changed.
- **Template** (`infra/template.yaml`): table, user pool and client, HTTP API with JWT authorizer, 7 functions, state machine, 5 roles, 4 log groups.
- **State machine** (`infra/statemachine/optimization-workflow.asl.json`): the five tasks, two choices, retries and `MarkJobFailed`.
- **Deployment identity** (`infra/bootstrap/deployer.yaml`): IAM user without access keys, three project policies, and a permissions boundary for all roles of the application.
- **Identity check** (`infra/scripts/lib/session.js`): the scripts that change something in AWS refuse the root user and every region but `ap-south-1`, and print no account data.
- **`npm run test:dynamodb-aws`** and **`npm run smoke:aws`**: see [ARCHITECTURE.md §13.4](./ARCHITECTURE.md#134-dynamodb-verification-in-m6) and [§13.5](./ARCHITECTURE.md#135-deployed-smoke-test).
- **Local smoke test**: its checks moved to `smokeChecks.js`, so that both smoke tests share them. Three steps are new (difference of two plans, swap by hand with 400 guests, activation of a stale plan); one repeated health check was removed.

### Decisions
- `ADR-019` own bundling with esbuild, `ADR-020` JSONata, `ADR-021` one gateway route per method, `ADR-022` deployment identity with a permissions boundary.
- **Changed from the plan**: `FinalizeJobFunction` has 512 MB and 30 s instead of 256 MB and 15 s, because the activation validates the whole plan. `MarkJobFailedFunction` has 30 s instead of 15 s. `amplify.yml` moved to M7.
- Visitors cannot sign up by themselves (`AllowSelfSignUp` is `false`).

### Defects Found and Fixed During M6
- **In-memory table in the bundles.** The first build contained `inMemoryTable.js`, because esbuild did not know that the module has no side effects. `packages/persistence` now declares it, and the build fails if development code is in a bundle.
- **CORS origins as text.** With a parameter of type `CommaDelimitedList`, the local SAM translator wrote the origins into the API definition as a string, where API Gateway needs a list. Found by reading the generated definition; `sam validate` had accepted it. Now CloudFormation splits the text.
- **Test interpreter.** It did not follow `Catch` in a state with `End`. The comparison with the local runner found this; the definition itself was right.

### Files Created / Modified
- Created: `infra/template.yaml`, `infra/samconfig.toml`, `infra/bootstrap/deployer.yaml`, `infra/statemachine/optimization-workflow.asl.json`, `infra/scripts/` (5 scripts, `lib/` with 4 modules), `infra/test/` (5 test files, 2 helpers), `packages/backend/src/aws/` (5 files), `packages/backend/test/aws/aws.test.js`, `packages/backend/scripts/smokeChecks.js`, and in `packages/persistence/test/`: `helpers/sharedTable.js`, `helpers/tableDefinition.js`, `contract/sharedTable.test.js`, `integration/dynamoDbAws.test.js`
- Modified: `package.json`, `package-lock.json`, the manifests of `packages/backend` and `packages/persistence`, `eslint.config.js`, `vitest.config.js`, `packages/backend/scripts/smoke.js`, `packages/backend/test/unit/developmentBoundary.test.js`, `packages/persistence/test/integration/dynamoDbLocal.test.js` (shared table definition), comments in five source files that called M6 future work, and the four documents

### Dependencies Added
- `packages/backend`: `@aws-sdk/client-sfn`, `@aws-sdk/client-lambda`
- Root, development only: `esbuild`, `jsonata`, `yaml`, `@aws-sdk/client-accessanalyzer`, `client-cloudformation`, `client-cloudwatch-logs`, `client-cognito-identity-provider`, `client-sts`
- `npm install` reported 0 vulnerabilities.

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm test` | Exit code `0`: **70 test files, 1052 tests passed**, none failed or skipped: domain 9 / 47, validator 8 / 54, optimizer 18 / 158, persistence 8 / 375, backend 22 / 371, infra 5 / 47 |
| `npm run lint` | Exit code `0`, no errors or warnings |
| `npm run smoke:backend` | Exit code `0`, 27 of 27 steps passed (local, data in memory) |
| `npm run build:lambda` | Bundles: `api` 1489 KB, `workflow` 1170 KB, `cleanup` 1087 KB |
| `npm run aws:validate` (`sam validate` with lint) | "is a valid SAM Template" |
| `npm run aws:build` (`sam build`) | "Build Succeeded" |
| `npm run aws:validate-policies` | 14 policies and trust policies: no error, no security warning. A deliberately wrong policy was reported, so the check works. |
| `aws cloudformation validate-template` (`deployer.yaml`) | Valid; needs `CAPABILITY_NAMED_IAM` |
| `node infra/scripts/test-dynamodb-aws.js` with the root session | Exit code `1`, refused before any change, as intended |
| Tests of `dynamoDbAws.test.js` on the **fake** endpoint (one trial) | All passed except the 1 MB page limit, which the fake endpoint does not have |
| `npm run test:dynamodb-aws`, `npm run aws:deploy`, `npm run smoke:aws` | **Not run in AWS** |

There are no AWS measurements. All times in the documents are local.

### Documentation Consistency Check
- All four documents were updated; requirements, constraints and acceptance criteria did not change. New: [PROJECT_REQUIREMENTS.md §7.5](./PROJECT_REQUIREMENTS.md#75-verification-status--aws-level-m6), [ARCHITECTURE.md §11.6](./ARCHITECTURE.md#116-resources-and-cost) and §13.5, and the AWS part of [PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity).

### Known Issues & Limitations
- **The DynamoDB adapter is still unverified** against DynamoDB, and the state machine has only run in an interpreter written from the documentation.
- **The permissions of the deployer may be incomplete.** They are derived from the template and the documentation. The first deployment shows whether an action is missing; it is then added to `deployer.yaml`.
- `smoke-aws.js` could only be checked in parts: its shared checks, its measurements and the identity check are tested, its calls to Cognito, Step Functions and the logs are not.
- A job whose execution is stopped by hand stays unfinished.
- The account limit of 10 concurrent Lambda executions is enough for a demo, but not for many simultaneous jobs.

### Deferred
- `amplify.yml` and Amplify Hosting: M7. Alarms, dashboards and an AWS Budget: optional, not part of the template.

### Next Step
The account owner sets up the deployment identity ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity)). Then, in this order: `npm run test:dynamodb-aws`, `npm run aws:deploy`, `npm run smoke:aws`, and the results are added here. M7 starts after that. The submission closes at midnight IST on 20 Dec 2026.

---

## 2026-12-19 — M6: Audit of the IAM Permissions

### Summary
Before the account owner creates the deployment identity, its permissions were audited against the AWS Service Authorization Reference, the permissions in the CloudFormation resource schemas, the source of the installed SAM CLI and the commands in the code. The template was corrected. **Nothing was deployed or created in AWS**, and no AWS credentials were used. M6 is still in progress; nothing was committed.

### Findings and Changes

| Area | Finding | Change |
| :--- | :--- | :--- |
| API Gateway | **Too broad**: every HTTP API in the region could be changed and deleted. | Only an API with the tag `Project=ShaadiSeatingSolver`; creating and tagging only through CloudFormation. |
| Cognito | **Too broad**: every user pool in the region could be changed, and users deleted in all of them. | Only the user pool with the tag, also for test users; creating and tagging only through CloudFormation. |
| S3 | One statement for bucket and objects. Uploads would have worked, because `*` in an ARN also covers `/`, but to every folder and also to a bucket of another account. | Two statements. Objects only under `shaadi-seating-solver-dev/` and in this account. |
| S3 | `s3:TagResource` was missing. CloudFormation lists it for a bucket with tags, and the SAM CLI creates one. | Added, with `s3:ListTagsForResource`. |
| CloudWatch Logs | `CreateLogStream` and `PutLogEvents` act on log streams. The old pattern covered them without saying so. | Boundary and roles name `log-group:…:log-stream:*`. |
| DynamoDB | Nothing was missing. The code uses Get, Query, Put, Update, Delete, TransactWrite and BatchWrite. IAM has **no** action `TransactWriteItems`; a transaction needs the actions of its members, and all four are allowed. | The boundary allows only `Query` on indexes. |
| IAM roles | Sufficient: the five roles have a boundary and inline policies, and SAM generates no role and attaches no managed policy. Changing the trust policy and deleting a role did not ask for the boundary. | Both ask for it now. `iam:AttachRolePolicy` stays forbidden. |
| Reads by CloudFormation | Missing: `cognito-idp:ListUserPoolClientSecrets`, `logs:GetDataProtectionPolicy`, `logs:DescribeIndexPolicies`, and `cloudformation:TagResource` for change sets. | Added. |
| Not needed | CloudWatch metrics, `AdminGetUser`, ownership and lifecycle settings of the bucket. | Removed. |

In `infra/template.yaml`, the user pool and the HTTP API now have the tag `Project`, and the roles name log streams. The actions on `*` that remain, with reasons, are in [ARCHITECTURE.md §11.4](./ARCHITECTURE.md#114-iam-least-privilege).

### Files Created / Modified
- Created: `infra/test/permissions.test.js`, `infra/test/helpers/iam.js`
- Modified: `infra/bootstrap/deployer.yaml`, `infra/template.yaml`, `infra/test/template.test.js`, `infra/test/application.test.js`, `ARCHITECTURE.md`, `PROJECT_CONTEXT.md`, `DEVELOPMENT_LOG.md`. `PROJECT_REQUIREMENTS.md` needed no change.

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm test` | Exit code `0`: **71 test files, 1109 tests passed**, none failed or skipped; infra 6 / 104, the other projects as before |
| `npm run lint` | Exit code `0` |
| `npm run aws:validate` (`sam validate` with lint) | "is a valid SAM Template", without AWS credentials |
| `npm run aws:build` | "Build Succeeded" |
| `cfn-lint` (from the SAM CLI) on `deployer.yaml` | Exit code `0`. A copy with a wrong action and a wrong effect was reported, so the check works. |
| Comparison with the Service Authorization Reference | No unknown action and no unsupported condition key. Two ARNs differ from the reference and follow the AWS guides: the SAM transform and `POST` on API Gateway tags. |
| `npm run aws:validate-policies` (IAM Access Analyzer) | **Not run** for the corrected policies. It needs an AWS session, and the only one belongs to the root user. |

### Known Issues & Limitations
- The conditions were checked against the documentation, not against AWS. If the first deployment reports `AccessDenied`, the conditions on API Gateway and Cognito are the first place to look.
- All stages of this project in one account would share the tag `Project`. There is only `dev`.

### Next Step
The account owner runs `npm run aws:validate-policies` and creates the identity ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity)). The rest of M6 is unchanged.

---

## 2026-12-19 — M6: DynamoDB Verified, First Deployment

### Summary
The account owner created the deployment identity. All AWS calls of this entry used it (profile `shaadi-dev`, region `ap-south-1`), never the root user. The DynamoDB adapter passed its contract against DynamoDB. The first deployment created every resource except the stage of the HTTP API, which needs a permission that AWS does not document. **M6 is not complete**: the API cannot be called yet, and the end-to-end test has not run. Nothing was committed.

| Level | Status |
| :--- | :--- |
| Verified against AWS | DynamoDB adapter; IAM policies (Access Analyzer); sign-in with a temporary Cognito user; CORS settings of the API |
| Deployed, not verified in use | 7 functions, state machine, table, user pool, HTTP API without a stage, roles, log groups |
| Missing | Stage `$default` of the HTTP API; `npm run smoke:aws`; AWS measurements |

### Defects Found and Fixed
- **Missing permission `apigateway:TagResource`** on `/apis/*/stages`. API Gateway checks it when CloudFormation creates a stage with tags. The Service Authorization Reference does not list it. Added to `deployer.yaml`, only through CloudFormation. **The account owner has to update the identity stack**; the deployer cannot change its own permissions.
- **The API had no CORS settings.** `AllowOrigins` was a function (`!Split`). In that case SAM puts the function in place of the whole CORS block, and API Gateway ignores it without an error. `sam validate`, `sam build` and the deployment all accepted it; the web app of M7 would have been blocked by the browser. This also corrects the fix in the entry "AWS Infrastructure, Local Part". Now the origins are a list: the local web app and the new parameter `WebAppOrigin`, which replaces `WebOrigins`. Checked on the deployed API.

### Files Modified
- `infra/template.yaml`, `infra/bootstrap/deployer.yaml`, `infra/scripts/validate-policies.js` (one known wrong finding), `infra/test/template.test.js`, `infra/test/permissions.test.js`, and the four documents

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm run aws:validate-policies` | Before the change: no error, no security warning. After it: the same, plus the known finding "The action apigateway:TagResource does not exist." |
| `npm run test:dynamodb-aws` | Exit code `0`: **110 tests passed** in 144.7 s; temporary table created and deleted |
| `sam deploy --no-execute-changeset` | 28 additions, all of this project |
| `npm run aws:deploy` (first) | Exit code `1`: 27 resources created, stage refused with `AccessDenied` |
| `npm run aws:deploy` (second, with the CORS fix) | Exit code `1`: API updated, stage refused for the same reason |
| Temporary Cognito user: create, set password, sign in, delete | All successful |
| `npm test` | Exit code `0`: **71 test files, 1111 tests passed**, infra 6 / 106 |
| `npm run lint` | Exit code `0` |
| `cfn-lint` on `deployer.yaml` | One warning, `W3037`: unknown action `apigateway:TagResource` (expected) |
| `npm run smoke:aws` | **Not run**, the API has no stage |

### Next Step
The account owner updates the identity stack ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity)). Then `npm run aws:deploy` and `npm run smoke:aws`.

---

## 2026-12-19 — M6: Deployment Completed and Verified on AWS

### Summary
**M6 is complete.** The account owner added the missing permission `apigateway:TagResource`, and the next deployment continued the existing stack and created the stage of the HTTP API. The stack was neither deleted nor rolled back. The end-to-end test passed on the deployed services, including ten rounds of the 400-guest workflow. All AWS calls used the deployment identity (profile `shaadi-dev`, region `ap-south-1`). M7 was not started, and nothing was committed or pushed.

| Level | Status |
| :--- | :--- |
| Deployed | All 28 resources of `shaadi-seating-solver-dev`, status `UPDATE_COMPLETE` |
| Verified on AWS | API Gateway with its public stage, CORS and throttling settings; Cognito sign-in; all 7 functions; Step Functions; DynamoDB; logs; deletion of events |
| Verified locally only | `NO_SOLUTION_FOUND`, the infeasible cases `F2`–`F4`, activation refused with `422`, repeated import through the API |
| Not part of M6 | Web app and Amplify Hosting (M7) |

### Changes
- `infra/scripts/smoke-aws.js`: a step for a job whose event is deleted while it runs, CORS on real answers, `-- --rounds=N` for measurements and four simultaneous jobs; job times with median, p95 and maximum.
- `infra/scripts/lib/measurements.js` (`summarizeJobs`) with a test; `changeRsvps` in `smokeChecks.js` is now shared. No application code, template or policy was changed after the deployment.
- The four documents.

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm run aws:deploy` | Exit code `0`: stage created, `UPDATE_COMPLETE` |
| `npm run smoke:aws` (first run, functions cold) | Exit code `0`: **36 of 36 steps** |
| `npm run smoke:aws -- --rounds=10` | Exit code `0`: **58 of 58 steps** |
| Executions of the state machine | 36 succeeded, 1 failed (the intended one); no retry in the four simultaneous jobs |
| Logs of both runs | No `5xx`, no `429`; errors only for the intended failure. None of 210 guest, family and note texts, no email address and no token in 2 220 lines. |
| Table after the tests | 0 records left of 15 events and 37 plans; the temporary users are deleted |
| `npm test` | Exit code `0`: **71 test files, 1112 tests passed**, infra 6 / 107 |
| `npm run lint`, `npm run aws:validate`, `npm run aws:validate-policies` | Exit code `0`; the known finding about `apigateway:TagResource` remains |
| `npm run smoke:backend` (local) | 27 of 27 steps |

### Measurements on AWS

| | `FULL` (11 jobs) | `INCREMENTAL` (12 jobs) |
| :--- | ---: | ---: |
| Solver, median / p95 | `501` / `557 ms` | `65` / `94 ms` |
| Request to stored result, median / p95 | `1217` / `1407 ms` | `824` / `1077 ms` |
| Execution, median / p95 | `1406` / `1664 ms` | `1057` / `1363 ms` |

Four `FULL` jobs at once: `1881 ms` median and `3308 ms` maximum from the request to the stored result. All details are in [ARCHITECTURE.md §10.5](./ARCHITECTURE.md#105-performance-on-aws-with-400-guests-measured-in-m6). `NFR-01` and `NFR-02` are met, so the optimizer budgets stay (`OD-01`).

### Known Issues & Limitations
- The account allows 10 concurrent Lambda executions. Four simultaneous jobs worked; more were not tried.
- A job whose execution is stopped by hand stays unfinished.
- The failure path was tested with a failure in the first task. Failures during staging were tested locally only.
- Sign-in was tested with the administrator flow. The SRP flow of the web app is enabled, but not tested before M7.
- The stack costs money when it is used, and a little for storage, backups and logs when it is not. There is no AWS Budget yet; the account owner can set one up.

### Next Step
The project owner reviews and approves the commit of M6. Then M7 (frontend): deploy with `WebAppOrigin` set to the Amplify address.

---

## 2026-12-19 — M7: Web App Finished and Verified Against AWS, Hosting Prepared

### Summary
The web app is finished for `P0` and works in Chrome with the deployed backend: sign-in at Cognito, the 400-guest wedding, optimization in Step Functions, a late family, re-optimization and activation. **M7 is not complete**: the app is not online. The Amplify app has to be created by the account owner's identity stack, and the deployment identity cannot update that stack itself. Nothing was committed or pushed, and M8 was not started.

| Level | Status |
| :--- | :--- |
| Verified in the browser with AWS | The production build on `http://localhost:5173`: 24 of 24 steps |
| Verified locally | 85 tests of the web app with the real backend code |
| Prepared, never run | Amplify app and branch, upload script, production CORS, browser test on the hosted site |

### Changes
- **`apps/web`**: ten screens, API client, Cognito sign-in, shared event data, polling of jobs ([ARCHITECTURE.md §16](./ARCHITECTURE.md#16-web-app-appsweb)). The new entry point [main.jsx](./apps/web/src/main.jsx) replaces the placeholder `apps/web/src/index.js` of M2.
- **`infra`**: the Amplify app, its branch and the policy `…-hosting` in `bootstrap/deployer.yaml`; the scripts `web-env.js`, `deploy-web.js`, `e2e-web.js` and `demo-event.js`; shared helpers in `scripts/lib`, which `smoke-aws.js` now uses too.
- **Decisions**: `ADR-023` (Amplify without Git), `ADR-024` (own sign-in page with SRP), `ADR-025` (the backend decides; tests against the real backend code).
- **Backend and SAM template**: not changed. The CORS parameter `WebAppOrigin` exists since M6.
- **ESLint and the boundary test**: rules and cases for the web app added; no existing rule or case was weakened.

### Defects Found and Fixed
- Found by the browser test and by looking at its pictures: the filters filled the full width, and after a re-optimization the result was outside the visible part of the page.
- Found while comparing the app with the requirements: there was no way to change an event, to rename or delete a family, to choose the priority of friends (`FR-07`), or to write notes for a conflict (`FR-06`). All were added, with tests.

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm test` | Exit code `0`: **78 test files, 1217 tests passed**, none skipped (web 7 / 85) |
| `npm run lint` | Exit code `0` |
| `npm run web:build` | Exit code `0`: about 168 kB of JavaScript after compression |
| `npm run e2e:web -- --url=http://localhost:5173` | Exit code `0`: **24 of 24 steps**, also after the last change of the app |
| Guests who kept their table in the browser test | 399 or 400 of 400, in five complete runs |
| `npm run smoke:aws` (after moving its helpers) | Exit code `0`: 37 of 37 steps |
| `npm run smoke:backend` (local) | 27 of 27 steps |
| `npm run demo:seed`, three times | First run: demo planner and wedding created (400 confirmed, 24 pending, 16 declined guests, 48 tables). Later runs: nothing created |
| `npm run aws:validate`, `npm run aws:validate-policies` | Exit code `0`, no errors or security warnings |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm run web:deploy` | **Not run**, there is no Amplify app |

### Known Issues & Limitations
- Not hosted, so nothing is known yet about the app on its final address.
- The demo wedding has no seating plan yet. Creating one is the first step of the demonstration.
- No screens for deleting an event, signing up or resetting a password; no import of CSV files; no formal accessibility audit. Browser tests run in Chrome only.
- Amplify Hosting will add a small cost for storage and traffic ([ARCHITECTURE.md §11.6](./ARCHITECTURE.md#116-resources-and-cost)).

### Next Step
The account owner updates the identity stack ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity), step 1). Then `npm run web:deploy`, `WebAppOrigin` in `infra/samconfig.toml`, `npm run aws:deploy`, `npm run smoke:aws` and `npm run e2e:web` on the hosted site. After that, the project owner reviews and commits M7.

---

## 2026-12-19 — M7: Web App Online on Amplify Hosting

### Summary
The account owner updated the identity stack. After that, the deployment identity (profile `shaadi-dev`) put the web app online at `https://main.d2q3x1flukypfm.amplifyapp.com` and added this address to the CORS settings of the API. The workflow of a planner works on the hosted site with Cognito, API Gateway, Lambda, Step Functions and DynamoDB. **M7 is not complete yet**: the rewrite rule of the Amplify app is wrong, and only the account owner can change it. Nothing was committed or pushed, and M8 was not started.

### Defect Found
Addresses inside the app, such as `/events/…/seating`, are redirected to the same address with a slash at the end, and then delivered as the right page with the status `404`. The cause is the status `404-200` in the rule from the previous entry. Until then, this rule had been checked as a template only, never on Amplify. The check in `npm run web:deploy` found it. The template now contains the rule of the AWS CDK library for single-page apps, with the status `200`, and its test also checks which addresses and files it matches. **The corrected rule itself has not run on Amplify yet.**

### Changes
- **AWS**: first upload to the Amplify app; `HttpApi` changed in place (the only change in the preview). No resource was replaced or deleted.
- **Files**: `infra/samconfig.toml` (`WebAppOrigin`), `infra/bootstrap/deployer.yaml` (rewrite rule, not applied), `infra/test/permissions.test.js`, and the four documents. The application code was not changed.

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| Outputs of the identity stack, `GetApp`, `GetBranch`, `ListJobs` with `shaadi-dev` | All allowed; stack `UPDATE_COMPLETE`, no Git connection |
| `npm run web:deploy` | Files online; exit code `1`, because an address inside the app answers `404` |
| `npm run aws:deploy` | Exit code `0`, `UPDATE_COMPLETE` |
| CORS preflights | The hosted site and `http://localhost:5173` are allowed; a foreign address and a similar one are not |
| `npm run e2e:web` on the hosted site | Exit code `1`: the first step expects the status `200` and gets `404` |
| Temporary copy of this test, which accepts only this status and the slash at the end | **24 of 24 steps**; 399 of 400 guests kept their table |
| Demo planner on the hosted site (reading only) | The demo wedding is shown with its 400 confirmed guests and 48 tables |
| `npm run smoke:aws` | Exit code `0`: 37 of 37 steps |
| `npm test`, `npm run lint` | Exit code `0`: 78 test files, 1217 tests passed |
| `npm run aws:validate-policies` | No errors or security warnings |

### Next Step
The account owner updates the identity stack once more ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity), step 1). Then `npm run web:deploy` and the unchanged `npm run e2e:web` have to pass on the hosted site.

---

## 2026-12-19 — M7 Completed: Rewrite Rule Corrected, Hosted Site Verified

### Summary
**M7 is complete.** The account owner applied the corrected rewrite rule with a second update of the identity stack. Every address of the app now answers `200`, also when it is opened directly or reloaded, and the unchanged browser test passes on `https://main.d2q3x1flukypfm.amplifyapp.com` with the real backend. Nothing was committed or pushed, and M8 was not started.

### Deployed Configuration
- **Rewrite rule** of the Amplify app `shaadi-seating-dev-web`, the only one: source `</^[^.]+$/>`, target `/index.html`, status `200`. Read from Amplify, and the same as in `infra/bootstrap/deployer.yaml`. The security headers are unchanged.
- **Web app**: deployment 2 on the branch `main`, with the same application code as deployment 1.
- **API**: CORS for the hosted site and `http://localhost:5173`, as before.
- **Files changed in this step**: only the four documents.

### Commands Executed & Real Results

| Level | Command | Result |
| :--- | :--- | :--- |
| Local | `npm run check` | Exit code `0`: lint without findings, **78 test files, 1217 tests passed**, none skipped |
| AWS | `npm run smoke:aws` | Exit code `0`: 37 of 37 steps |
| Hosting | `npm run web:deploy` | Exit code `0`: 11 files online, page, headers and CORS checked |
| Hosted site | `npm run e2e:web`, unchanged | Exit code `0`: **24 of 24 steps**; 400 of 400 guests kept their table, 4 were added |
| Hosted site | Nine addresses in Chrome as the demo planner, reading only: `/`, `/events`, the demo event and its six screens | Each `200` without a redirect, opened and reloaded; no browser errors |
| Hosted site | A file that does not exist | `404`, as intended |

### Known Issues & Limitations
- The demo wedding has no seating plan yet. Creating one is the first step of the demonstration.
- No screens for deleting an event, signing up or resetting a password; no import of CSV files; no formal accessibility audit. Browser tests run in Chrome only.
- The services cost money ([ARCHITECTURE.md §11.6](./ARCHITECTURE.md#116-resources-and-cost)). There is no AWS Budget yet; the account owner can set one up.

### Next Step
The project owner reviews M7 and approves the commit. Then M8.

---

## 2026-12-19 — Documentation Audit Before M8

### Summary
Checked the four documents against each other and against the repository. Only the documents were changed: no code, test, script or AWS resource. M7 is still not committed, and M8 was not started.

### Corrections
- **Broken link**: the entry of M2 linked to `apps/web/src/index.js`, the placeholder that M7 replaced. At the owner's request, the entry now names the old file as text and links to its successor, [main.jsx](./apps/web/src/main.jsx). The first entry of M7 no longer mentions the old link.
- **Outdated wording**:
  - `PROJECT_CONTEXT.md`: the review note, and "plans to deploy", although the project is deployed.
  - `PROJECT_REQUIREMENTS.md`: the columns "Still pending" in §7.3 and §7.4 listed work that has been done since. They now say at which milestone it was open and where the later results are.
  - `ARCHITECTURE.md`: the review note, the reference to the AWS measurements in §10.4, and the 37 steps of M7 in §13.5.
- No requirement, decision, status or test result was changed.

### Reported Script `preview`
`npm run preview -w @shaadi/web` is correct: the script is in [apps/web/package.json](./apps/web/package.json). A temporary checker outside the repository had looked for it only in the root `package.json`. The checker was corrected; the project needed no change. The repository has no documentation checker of its own.

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm run check` | Exit code `0`: lint without findings, 78 test files, 1217 tests passed |
| `git diff --check` | Exit code `0` |
| Temporary checker: links, anchors, section numbers and npm scripts in all four documents | No broken link, anchor or section number. Two remaining reports are correct history: a command with a local path (Task 1), and the script `bench`, which the entry of M4 names as removed. |

No command was run against AWS.

### Next Step
The project owner reviews M7 and approves the commit. Then M8.

---

## 2026-12-19 — M8: Security Audit and Submission Documents

### Summary
The repository was audited for publication, and the documents for the submission were written. The application, the optimizer, the infrastructure and the deployment were not changed. **M8 is in progress**: publishing the repository, recording and uploading the video, and submitting the form are still open.

### Security Audit of the Complete History
All 8 commits were checked: 441 versions of files, and the commit messages.

| Check | Result |
| :--- | :--- |
| Gitleaks 8.30.1 (checksum verified), all commits | No leaks found |
| Own search: AWS keys, private keys, tokens, passwords, GitHub tokens, AWS account numbers | None. The matches are invented values in tests, such as the account `123456789012`. |
| Comparison with the real local values in `.env.demo` and `apps/web/.env.local` | The password, the address of the API and the IDs of the user pool were never committed. Only the region and the invented address `demo-planner@example.com` are in the repository. |
| Files that should not be there (`.env*`, logs, builds, keys, browser data) | None, in any commit |
| Dates | All commits are from 2026-12-18 and 2026-12-19, after the opening of the event on 2026-12-17, 8 AM IST |
| Personal data | One finding: the entry of Task 1 in this file contained a local folder path with a user name, in the first 7 commits |

**Correction of the history.** Before the change, a complete backup was made with `git bundle`, verified and restored once as a test. Then `git-filter-repo` replaced the path with `<project root>` in a separate clone. The comparison of the old and the new history:
- authors, dates, time zones, order and messages of all 8 commits are identical;
- in each of the first 7 commits exactly one line of `DEVELOPMENT_LOG.md` differs, and the files of the last commit are identical;
- the path is in no commit any more.

Nothing had been published before, so nothing was overwritten on a server. **The commit IDs changed**: IDs in older entries of this log do not exist any more, and the commits are found by their messages.

`.gitignore` now also covers credential files, browser test results, and files of editors and operating systems.

### Files
- **New**: [README.md](./README.md), [SUBMISSION_WRITEUP.md](./SUBMISSION_WRITEUP.md), [DEMO_SCRIPT.md](./DEMO_SCRIPT.md), six pictures in `docs/screenshots/`
- **Changed**: `.gitignore` and the four documents. `OD-06` and `OD-08` are resolved.

### Commands Executed & Real Results

| Check | Result |
| :--- | :--- |
| `npm run check` | Exit code `0`: lint without findings, 78 test files, 1217 tests passed |
| The steps of the demo video on the hosted site in Chrome, twice, each with a temporary event | All worked, without browser errors. 400 of 400 guests were seated; after a family of four confirmed, 400 and 399 of 400 kept their table. The temporary events were deleted, and the demo wedding was not changed. |
| Waiting time for the optimization on the screen | 7.0 s the first time, 3.4 s the second time; re-optimization 2.9 s and 2.4 s |
| Local setup of the README in a fresh clone | `npm ci`, the local backend with the sample wedding, and the web app worked |
| Licences of all direct dependencies | MIT, Apache-2.0, ISC and SIL OFL 1.1 |

No AWS command was run, and nothing was deployed.

### Open
- The project has no licence file. The project owner has to choose one.
- The demonstration wedding still has no plan. The video uses a fresh event for each take ([DEMO_SCRIPT.md](./DEMO_SCRIPT.md)).

### Next Step
Publish the repository on GitHub, record and upload the video, and submit the form before midnight IST on 20 Dec 2026.

---

## 2026-12-19 — M8: MIT License and Release Check Before the Publication

### Summary
The project owner chose the MIT License, with the copyright holder Sumit Singha Roy, and approved the publication at [Sumit-412005/shaadi-seating-solver](https://github.com/Sumit-412005/shaadi-seating-solver). This entry is part of the last commit before the first push, so it cannot contain the checks of the public repository. The application, the infrastructure and the deployment were not changed. **M8 is still in progress**: the video and the form are open.

### Email Address in the History
After the previous entry, at the owner's request, the private email address of the author was replaced by a GitHub noreply address in all 9 commits. A second backup was made and tested before. The comparison of every commit showed the same names, dates, time zones, messages, order and files. **The commit IDs changed once more.** Nothing had been published before.

### Files
- **New**: [LICENSE](./LICENSE)
- **Changed**: [README.md](./README.md) (address for `git clone`, licence, AI tools), [SUBMISSION_WRITEUP.md](./SUBMISSION_WRITEUP.md) (link to the code, licence, AI tools), [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) (address of the repository), and the status in the other three documents

### Commands Executed & Real Results

| Check | Result |
| :--- | :--- |
| Gitleaks 8.30.1, all 9 commits | No leaks found |
| Own search in all 455 versions of files and in the messages: keys, tokens, passwords, values of `.env.demo` and `apps/web/.env.local`, private email address, local folder paths | No secret and no personal path. Found again: the region, the invented address `demo-planner@example.com`, and invented test values. |
| Environment files in the history | Only `.env.example` and `apps/web/.env.example`, with placeholders |
| The six pictures in `docs/screenshots/`, looked at one by one | Real app with generated guests; no password, token, path or AWS account number |
| Licences of all installed packages, from `package-lock.json` | Runtime: MIT, Apache-2.0, ISC, BSD-3-Clause, 0BSD, and SIL OFL 1.1 for the two fonts. Development tools also: BSD-2-Clause, BlueOak-1.0.0, MPL-2.0 (Lightning CSS) and CC BY 4.0 (caniuse-lite). No package is copied into the repository. |
| `npm run check` | Exit code `0`: lint without findings, 78 test files, 1217 tests passed |
| Hosted site | Answers with `200`, also for `/events` |

The tests on AWS and in the browser were not repeated, and no AWS command was run.

### Next Step
Push `main`, check the public repository, record and upload the video, and submit the form before midnight IST on 20 Dec 2026.

---

## 2026-12-19 — Defect: a Missing Wheelchair Seat Was Also Reported as a Missing Warm Seat

### Summary
The project owner found a wrong number in the feasibility check of the deployed app. The cause was the formula of `F5` in the validator, together with an unclear label. Both are corrected, with regression tests. No data in AWS was changed. The deployment is a separate step and not part of this entry.

### Defect
An event with 8 confirmed guests and one `NEUTRAL` table (10 seats, 1 of them for a wheelchair). Two guests need a wheelchair seat, nobody needs warmth. The app correctly said that no plan is possible, but gave two reasons:

| Check | Shown | Correct |
| :--- | :--- | :--- |
| `F2` Wheelchair seats | 2 needed, 1 there | the same |
| `F5` "Warm seats, with wheelchair users who need them" | **1 needed, 0 there** | 0 needed, 0 there |

### Data Flow
Read in the deployed app with the demo planner, with `GET` requests and the feasibility request, which stores nothing:
- The numbers belong to the event "Accessibility Capacity Stress Test". The two events "Winter Grand Reception" of the same planner have 440 guests each and are feasible.
- Both guests are stored with `requiresWheelchair: true`, `requiresWarmSeating: false`, `preferredZone: null`. All flags of all guests in these three events are booleans, and no record belongs to another event.
- The report was computed from the current data version. The local validator gives the same wrong number for the same records.

So the form, the API, the storage and the snapshot are correct. The API refuses `"false"` and every other value that is not a boolean.

### Root Cause
`F5` also counts wheelchair users who do not need warmth, if they find no wheelchair seat at the other tables, because they then take a seat at a warm table. The formula `|H| + max(0, |W\WH| − wc(NonWarm))` did not ask whether the warm tables have a wheelchair seat for them. Here they have none. The guest without a wheelchair seat, whom `F2` had already reported, was counted once more as a guest for a warm seat. The label then read as if this guest needed warmth.

### Correction
- [feasibility.js](./packages/validator/src/feasibility.js): the overflow is at most the number of wheelchair seats at warm tables that are not needed by guests who need both. Definition: [ARCHITECTURE.md §7.1](./ARCHITECTURE.md#71-checkfeasibility--sound-necessary-conditions).
- [labels.js](./apps/web/src/lib/labels.js): `F5` is now "Seats at warm tables, with wheelchair users who only fit there".
- **The verdict of an event never changes**: the number differs only when `F2` or `F4` fails, and then no plan is possible anyway. The seven required rules, the optimizer and the API are unchanged.

### Tests Added (30)
- **Validator**: 14 in [wheelchairWarmDemand.test.js](./packages/validator/test/unit/wheelchairWarmDemand.test.js), compared with brute force. The exhaustive test over 23 940 small events now also requires that `F3`–`F5` never fail if nobody needs warmth.
- **Persistence**: the needs of a guest after creating, changing and loading the snapshot, on every implementation of the table (3).
- **API**: the flags as stored, missing and with wrong types, for adding, changing and importing (8); the shortage in the check and in a job, fresh data in every check, and two events side by side (3).
- **Web app**: taking away the need for warmth in the form, and the rows of the check (2).

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| New tests with the old code | The tests of the wrong number failed, also the exhaustive one. The tests of the form, the storage and the types passed. |
| `npm run check` | Exit code `0`: lint without findings, 79 test files, 1247 tests passed |
| Old and new formula for 95 256 combinations of counts | Same verdict for all; different number only where `F2` or `F4` fails |
| The records of the event with the corrected validator | `INFEASIBLE`, only `F2` fails (deficit 1), `F5` 0 needed, 0 there |
| `npm run build -w @shaadi/web`, `npm run build:lambda` | Exit code `0` |

### Known Issues & Limitations
- The deployed app shows the old number until the backend and the web app are deployed again.
- `npm run test:dynamodb-aws` was not run; it now has one more test.
- **A test can fail by chance.** [requestSequences.property.test.js](./packages/backend/test/property/requestSequences.property.test.js) requires that its 60 random sequences contain at least one infeasible job. This failed in 1 of 102 runs with the code published before this change, and in 2 of 46 runs of the backend tests now. No rule of the application was broken in the run whose output was kept. The test was not changed.

### Next Step
The project owner reviewed the correction and approved the commit, the push and the deployment. Next: deploy the backend and the web app, and check the event in the deployed app.

## 2026-12-19 — Release Audit: 18 Defects Corrected, and a Test That Failed by Chance

### Summary
The project owner asked for a complete audit before the next deployment, with independent edge cases instead of trust in the documents and the existing tests. It ran only on the development computer. Nothing was deployed, and no data in AWS was read or changed.

- **No defect** was found in the optimizer, in the seven required rules, in the feasibility numbers (with the correction of `F5`), in the storage, or in signing in and the separation of planners and events.
- **18 defects** were found and corrected, none of them critical. 15 are in the web app, mostly in what it says when an answer gets lost, or when the event has changed since the page was loaded. Two are in the checks of the input, and one is a number that the backend stores with a plan.
- One backend test failed by chance. It is corrected, not skipped.
- The optimizer, the validator, the storage, the infrastructure and the dependencies are unchanged. The only new field is optional and needs no migration.

### Audit Matrix
"Severity" is the damage if the area were handled wrongly, not the severity of a defect that was found. "Temporary" means a script that is not part of the repository.

| Area | Edge cases | Expected | Tests before | Added | Severity |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Names and texts** | Empty, only spaces, 120 and 121 characters, invisible characters, half characters, the same name twice | Refused with `422`, or stored as given | `guests`, `inputValidity` | Yes: invisible and half characters, values of any type | Medium |
| **Needs, RSVP status, family** | `"false"`, `0`, `null`, missing flags, unknown status or family, the same `externalId` twice | Never converted; a missing flag is `false` | `guests` | No | High |
| **RSVP batch** | Every change of status, unknown and repeated guests, an empty list, 51 entries, one outdated version | All or nothing; only confirmed guests need a seat | `guests`, `requestSequences` | In the app: a guest who was deleted elsewhere | High |
| **Tables and seats** | 0, 1, 30 and 31 seats, wheelchair seats up to and above the capacity, exact fit, one guest too many, no table, no guest | Refused, or the right verdict | `relationshipsAndTables`, `feasibility`, `validator.property` (every event up to 2 tables, 3 seats, 5 guests) | In the app: numbers after a table was deleted or made smaller | High |
| **Wheelchair and warmth** | Every combination, required and preferred, exactly enough, one too few | A wish never becomes a requirement | `wheelchairWarmDemand` (23 940 small events) | No | High |
| **Conflicts and friends** | Both directions, twice, with oneself, unknown guests, inside a family, friend and conflict for one pair, large groups | One relationship for each pair; conflicts come first | `relationshipsAndTables`, `constraints`, `legality`, `feasibility` | No | High |
| **Optimizer** | No, one or many solutions, full tables, dense conflicts, locks, small budgets, timeout, the same seed | A complete valid plan or an honest outcome, never half a plan | 158 tests of the package | Temporary: 60 000 random events against brute force | High |
| **Re-optimization** | New guests with every need, a conflict with somebody seated, declines, tables removed, locks, too few seats | Few guests move; an impossible change is named | `reoptimizeSeating`, `reoptimizer`, `sampleWedding` | Temporary: 16 240 random changes, and the table below | High |
| **Feasibility check** | Every number, locked seats, another event, data that changed later | The numbers belong to the data on the screen | `feasibility`, `arbitraryPlans`, `optimization` | Yes: data version of a result, old results, locked seats | High |
| **Storage** | Every field after a round trip, each database call fails in turn, unknown records, two events | Complete or unchanged; events never mix | Contract tests on three tables, `databaseFaults`, `tableEquivalence` | Temporary: 31 requests with IDs of another event | High |
| **API and sign-in** | No, expired and foreign tokens, broken JSON, wrong types, too large, unknown IDs and routes | `4xx` with a reason, never `500`; nothing about other planners | `http`, `routes` (all 46 routes), `signIn` | Yes: every value of every request body replaced by 14 other values | High |
| **Workflow** | Repeated tasks, lost seats, data changed or event deleted during the run, timeout | Always an end; only IDs and codes between the steps | `optimizationWorkflow`, `localWorkflow`, `infra/workflow` | Yes: the data version of the report | High |
| **Web app: lost answers** | A change is stored, but its answer or the new data does not arrive | Never "not saved" for something that was stored | None | Yes: 13 in `freshness`, 14 in `client` | High |
| **Web app: changes elsewhere** | Another tab or planner changes guests, tables or the plan | Nothing is overwritten, and a second attempt works | `planning` (one conflict) | Yes: 7 in `freshness` | Medium |
| **Web app: everyday use** | Clicking twice, a reload during a job, leaving a page, the end of the session, a wrong address, a phone | One request, the job is followed, sign-in again | `eventData`, `planning`, `signIn` | Temporary: 48 checks in Chrome | Medium |
| **Import** | Broken JSON, an empty document, missing fields, unknown references, repeated IDs, 501 guests, stopped halfway, sent three times at once | Refused as a whole, or completed later; nothing twice | `imports` | Temporary: maximum size, parallel requests | High |
| **Size** | 1 000 guests, 200 tables, 5 000 relationships | Within the limits of the Lambda functions | `performance`, benchmarks with 400 guests | Temporary: the maximum size | Medium |
| **Secrets and rights** | Files and history, logs, error texts, roles, CORS, the local sign-in | Nothing secret anywhere; no local sign-in in deployed code | `utils`, `permissions`, `template`, `developmentBoundary`, `build` | Scan of all files and commits | High |

### Defects and Corrections
Every defect was reproduced before the correction, and has a regression test that failed with the old code. Tests without another name are in [freshness.test.jsx](./apps/web/test/app/freshness.test.jsx).

| # | Severity | What was wrong | Cause and correction | Regression test |
| ---: | :--- | :--- | :--- | :--- |
| 1 | Medium | A change was stored, but the new data could not be loaded: the app said "The guest was not saved." A second click stored the guest twice. | Saving and loading were one action with one error. Loading again never fails now ([EventData.jsx](./apps/web/src/state/EventData.jsx)); a notice says that the page may show older data. | "a change that was stored, while the new data cannot be loaded" (6) |
| 2 | Medium | When an answer got lost, the app also said "not saved". | It could not tell a refusal from a lost answer. `ApiError.isUncertain` ([client.js](./apps/web/src/api/client.js)) does. The app says that it is not certain, and loads the data. | "a change whose answer got lost" (7), `client` |
| 3 | Medium | "No plan is possible" and its numbers stayed on the screen after the event had changed. | A job did not say to which state of the data it belongs. It stores `inputDataVersion` now. Older results are shown only as earlier results. | "an answer about older data" (5), `optimizationWorkflow` |
| 4 | Medium | Guests of a deleted or smaller table counted as seated, and the number of taken wheelchair seats could be wrong. | The app did not compare the seats of the plan with the tables. | "tables that have changed since the plan was made" (3) |
| 5 | Medium | After declines: "10 of 7 confirmed guests seated". | Backend and app counted seats. They count confirmed guests with an existing seat now ([planReview.js](./packages/backend/src/services/planReview.js), [seating.js](./apps/web/src/lib/seating.js)). | `plans`, `eventData`, `lib` |
| 6 | Low | A slow older answer could replace newer data. | Answers had no order. They are numbered now. | "a slow answer does not replace newer data" |
| 7 | Low | Names of only invisible characters, or with half a character, were accepted. | Only spaces were removed before the check. It now wants a visible character and valid Unicode ([inputValidity.js](./packages/domain/src/inputValidity.js)). | `inputValidity`, [anyInput.test.js](./packages/backend/test/api/anyInput.test.js) |
| 8 | Low | Some wrong values led to `500` instead of `422`. | The message was made with `toString`, which can be missing in an object from JSON. | `anyInput` |
| 9 | Low | After a conflict, a table could not be saved until the page was loaded again. | The new version of the table was not loaded. | "a table can be saved after a second look…" |
| 10 | Low | The answers of a family could not be saved after one of its guests was deleted elsewhere. | The app still sent the answer of the deleted guest. | "the answers of the other guests can be saved…" |
| 11 | Low | After other changes elsewhere, some steps did not work until the page was loaded again: deleting a table that is used now, moving a guest, choosing a replaced plan, "Check the plan again". After an optimization, guests who were added elsewhere had no name. | The app loaded only a part of the data again, or nothing after a refusal. | "somebody else has changed the event" (7) |
| 12 | Low | Only the first 100 events were listed. | The other pages were not read. | `eventData` |
| 13 | Low | After a lost connection, the page for late RSVPs did not lead to the new plan. | It only remembered jobs that it had followed to the end. | "after a lost connection, the RSVP page still leads to the new plan" |
| 14 | Low | The suggested name of a new table could be taken already. | It came from the number of tables. | `lib` |
| 15 | Low | An unknown filter in the address broke the list of guests. | The filter was not checked. | `lib` |
| 16 | Low | If only locked seats prevented a plan, the app blamed the tables. | The numbers leave out locked seats, but the app did not say so. | "locked seats are named…", "a search that ended without a plan…" |
| 17 | Low | Reasons had technical IDs instead of names, for example when a move was refused. | The messages of the backend were shown as they are. | `planning`, `lib` |
| 18 | Low | After "Check again", notes of the check before could stay on the screen. | Several notes had the same React key. Every web test now also fails if React reports such a mistake. | "a new check replaces every note…" |

Defects 5, 17 and 18 were found by using the app in Chrome, after all automated tests had passed.

### The Test That Failed by Chance
[requestSequences.property.test.js](./packages/backend/test/property/requestSequences.property.test.js) sends random sequences of requests, and at the end it wants to have seen eleven kinds of outcomes. The rarest, an event for which no plan is possible any more, was sometimes missing in all 60 sequences. So the cause was the test data, not the application. Two fixed sequences now run first and reach every outcome; the 60 random ones follow as before. The requirement is the same. The test passed **251 of 251** repetitions, 51 of them after the last change of the backend. Before, it failed in 2 of 46 runs.

### How Many Guests Move
The sample wedding with 400 seated guests, then one change and a re-optimization. Every result was valid and took 21 to 38 ms. These are examples, not a guarantee.

| Change | Guests at another table |
| :--- | ---: |
| Nothing, or one pending guest confirms | 0 |
| All 40 other guests confirm | 6 |
| A new guest of a seated family / without a family / five new guests of five families | 1 / 1 / 2 |
| A new guest who needs a wheelchair seat / warmth / both | 0 / 1 / 2 |
| A new guest in conflict with 10 seated guests / a new conflict between two guests at one table | 1 / 2 |
| One guest / 20 guests are not coming any more | 0 / 4 of 380 |
| A seated guest now needs a wheelchair seat / warmth | 1 / 0 |
| A table loses two seats / is removed | 2 / 15 |
| 12 changes at once, every tenth seat locked | 2 of 394, and one lock had to be opened |
| 497 guests for 496 seats, 28 wheelchair users for 27 seats, or 12 guests with both needs for 11 seats | No plan: `INFEASIBLE` with `F1`, `F2` or `F4`; the active plan stays |

### Tests Added (109)
Domain 26, backend 30, web app 53. Two new files: `anyInput.test.js` (28 tests) and `freshness.test.jsx` (32).

### Commands Executed & Real Results

| Command | Result |
| :--- | :--- |
| `npm run check` before the first change | Exit code `0`: 79 test files, 1247 tests passed |
| `npm run check` after the last change | Exit code `0`: lint without findings, **81 test files, 1356 tests passed**, none skipped. A second complete run had the same result. |
| The new tests with the code from before the audit (in a separate copy) | 292 tests ran: all of the web app, and the changed test files of the backend and the domain. 88 failed, at least one for each of the 18 defects. With the corrected code, all 292 pass. |
| `npm run build -w @shaadi/web`, `npm run build:lambda` | Exit code `0`; no local settings in the bundles |
| `npm run smoke:backend` | 27 of 27 steps |
| The app in Chrome with the local backend (temporary script) | 48 of 48 checks, no error in the console, no request to another address. Desktop, and seven pages at the width of a phone. |
| `npm run bench:optimizer` | `FULL`, 10 seeds: median `281.9 ms`, p95 `318.7 ms`; 400 of 400 seated, no violation, scores as in M4. `INCREMENTAL`: median `29.0 ms`, at least `99.49%` of the unaffected guests kept their table. |
| `npm run measure:backend` | `FULL` job `291.05 ms`, `INCREMENTAL` job `49.26 ms`, RSVP batch to the new active plan `63.19 ms` (medians, in memory); every plan valid |
| 60 000 random small events, `FULL` (temporary) | 24 964 have a solution, and all got a valid plan. The other 35 036 got none, and brute force confirms that there is none. |
| 16 240 random changes, `INCREMENTAL` (temporary) | 13 849 valid plans; 2 309 have no solution; 82 have one only without the locks, which the app now says |
| 7 304 random requests (temporary) | No `500`, no contradiction in the stored data |
| Events of the maximum size (temporary) | Solver `0.3`–`1.7 s` with a solution, `4.8 s` for the hardest search without one; largest answer 660 KB |
| gitleaks for all files and commits | No finding |

### Not Run
Everything that needs AWS: `npm run smoke:aws`, `npm run e2e:web`, `npm run test:dynamodb-aws`, `npm run aws:validate-policies`. `npm audit` was not repeated; the dependencies are the same as in M7.

### Known Issues & Limitations
- The hosted site has these defects, and the old number of `F5`, until the next deployment.
- Jobs that were stored before have no data version. The app shows their result as an earlier one, without numbers and reasons.
- New limitations of the web app are in [ARCHITECTURE.md §16.5](./ARCHITECTURE.md#165-limitations), for example: changes by others appear only after a reload, an optimization or a check, and creating a single record is not idempotent.
- How DynamoDB answers to an ID of more than 1 KB in an address is not tested. At worst, the API answers `500` and changes nothing.

### Next Step
The project owner reviews the changes and decides on the commit, the push and the deployment. The order matters: **first the backend** (`npm run aws:deploy`), then the web app (`npm run web:deploy`). The web app from before the audit works with the new backend (87 of 87 tests), also in a tab that stays open. The new web app with the old backend would show a new "No plan is possible" only as an earlier result, without its reasons (135 of 140 tests). After a deployment, the live site has to be checked with the existing events.

---

## 2026-12-20 — Final Release: the Audited Version Is Live

### Summary
With the approval of the project owner, the audited version (commit `a628ff6`) was deployed to the existing stack and the existing Amplify app: first the backend, then the web app. An earlier release attempt with Google Antigravity had stopped after the commit and the push, and had deployed nothing. No event, guest, table or plan was changed.

### Deployment

| Part | Result |
| :--- | :--- |
| **Preview** | A change set for `shaadi-seating-solver-dev` in `ap-south-1`. Seven direct changes, each only `Code/S3Key` of an existing function. Two roles, the HTTP API and the state machine were listed as well, but only because they refer to the functions: the proposed values and the live ones were the same. |
| **Backend** | The reviewed change set ran at 02:28 IST (20:58 UTC on 19 December), with the result `UPDATE_COMPLETE`. The events of the stack name only the 7 functions: API, cleanup, and the five workflow tasks. Their code is the build of `a628ff6`. |
| **Other resources** | All 28 resources have the same IDs. The settings of both roles, the API and the state machine were compared before and after: no difference. |
| **Web app** | Deployment 3 of `shaadi-seating-dev-web`, 02:31 IST, status `SUCCEED`. All 11 files of the live site are identical to the build of `a628ff6`. |

The functions also received a newer patch version of `nodejs24.x`. Their runtime setting is "Auto", so AWS chooses the latest one when a function is updated. The setting itself is unchanged.

### Tests Executed

| Test | Result |
| :--- | :--- |
| `npm run check` on `a628ff6`, on the development computer | 81 test files, 1356 tests passed, none skipped |
| `npm run smoke:backend` (local) | 27 of 27 steps |
| Read-only checks of the live site in Chrome, after the deployment (temporary script that blocks every write) | **24 of 24**, no error in the console, no failed request |
| "Accessibility Capacity Stress Test" on the live site | 8 seats needed, 10 there; 2 wheelchair seats needed, 1 there; **0 warm seats needed** (before the deployment wrongly 1). `INFEASIBLE`, only because of the wheelchair seats. |
| "Winter Grand Reception" with the active plan (`evt_01MA78P9JTBDC1VQW94DWT9W02`) | 400 of 400 confirmed guests seated at 48 tables, no guest and no seat twice, none of the seven rules broken |
| The four events before and after the release: event, guests, families, relationships, tables, plans with seats, jobs, history | Identical, field by field |
| Logs of the functions and the API since the deployment | No error, no warning |

The feasibility check and the validation of a plan are `POST` requests, but they only read.

### Not Run
The end-to-end tests that write data or start optimizations (`npm run smoke:aws`, `npm run e2e:web`, `npm run test:dynamodb-aws`) were not repeated with this version. Their last results are from before the release audit. So the optimization workflow with the new code is tested locally, but not on AWS.

### Documentation
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md): the video now uses the existing demo event and stored results. It creates no event and starts no optimization. This replaces the earlier plan with a fresh event for each take.
- [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md), [README.md](./README.md) and [SUBMISSION_WRITEUP.md](./SUBMISSION_WRITEUP.md): state of the release, the four events, and which results belong to which version. "Wedding of Ananya and Kabir" has three plans, not none.

### Known Issues & Limitations
- Two events have the same name. Only the ID tells the demo event from the one without a plan.
- The limitations of the release audit that concern the app itself still apply. Its note about the old defects on the hosted site is settled.

### Next Step
The project owner records the video and submits the form.
