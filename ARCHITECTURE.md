# Shaadi Seating Solver — Technical Architecture

> **Related Documents**: [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) | [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) | [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md)
>
> **Last reviewed**: 2026-12-19 (M7 completed — web app in §16, `ADR-023`..`ADR-025`). Requirement IDs (`FR-*`, `HC-*`, `IV-*`, `SP-*`, `NFR-*`, `AC-*`, `DR-*`, `OD-*`) are defined in [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md).

---

## 1. System Architecture Overview

Shaadi Seating Solver is a **modular monorepo** written in **JavaScript (ES Modules + JSDoc)**. The computational core (domain, validator, optimizer) is pure JavaScript with no dependency on React or AWS, so it runs identically in unit tests, in AWS Lambda and (validator only) in the browser.

```mermaid
flowchart TB
    User["Planner / Host (Browser)"]
    Amplify["AWS Amplify Hosting<br/>apps/web (React + Vite + Tailwind)"]
    Cognito["Amazon Cognito User Pool"]
    APIGW["Amazon API Gateway HTTP API<br/>JWT authorizer"]
    ApiFn["ApiFunction (Lambda)<br/>packages/backend HTTP router"]

    subgraph SFN["AWS Step Functions — OptimizationWorkflow (Standard)"]
        S1["LoadAndCheckFeasibility"]
        C1{"check outcome"}
        S2["OptimizeAndStagePlan"]
        C2{"solve outcome"}
        S3["VerifyStagedPlan"]
        S4["FinalizeJob"]
        SF["MarkJobFailed (Catch)"]
    end

    DDB[("Amazon DynamoDB<br/>single table + 1 GSI")]
    CW["Amazon CloudWatch Logs"]

    User --> Amplify
    User --> Cognito
    Amplify -->|"HTTPS + Bearer JWT"| APIGW --> ApiFn
    ApiFn --> DDB
    ApiFn -->|"StartExecution {jobId, eventId}"| S1
    S1 --> C1
    C1 -->|"FEASIBLE"| S2
    C1 -->|"INFEASIBLE / INVALID_INPUT"| S4
    S2 --> C2
    C2 -->|"STAGED"| S3 --> S4
    C2 -->|"NO_SOLUTION_FOUND / INFEASIBLE"| S4
    S1 & S2 & S3 & S4 -.->|"Catch States.ALL"| SF
    S1 & S2 & S3 & S4 & SF --> DDB
    ApiFn & SFN --> CW
```

**Key principle**: Step Functions passes only identifiers and small outcome codes between states. Every task loads what it needs from DynamoDB and writes large results (assignments, reports) directly to DynamoDB (`ADR-008`).

---

## 2. Module Independence & Dependency Rules

| Module | Path | Responsibility | Allowed dependencies | Forbidden |
| :--- | :--- | :--- | :--- | :--- |
| **Domain** | `packages/domain` | Enums, entity factories, ID helpers, input validity rules `IV-01`..`IV-06`, canonicalization, deterministic sample-wedding generator. | none | React, DOM, Vite, `@aws-sdk/*`, any other workspace package |
| **Validator** | `packages/validator` | Feasibility checks `F1`–`F8`, `validatePlan` (`HC-01`..`HC-07`), scoring `SP-01`..`SP-05`, manual-adjustment checks. | `domain` | React, DOM, `@aws-sdk/*`, `optimizer`, `persistence`, `backend` |
| **Optimizer** | `packages/optimizer` | Seeded PRNG, solver state, constructive + repair, simulated annealing, seat assignment, incremental re-optimizer, explanations, `PlanDiff`. | `domain`, `validator` | React, DOM, `@aws-sdk/*`, `persistence`, `backend` |
| **Persistence** | `packages/persistence` | DynamoDB repositories implementing repository interfaces, key builders, batch writer, transactions. | `domain`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` | React, `optimizer`, `backend`, API Gateway event types |
| **Backend** | `packages/backend` | Use-case services, HTTP router/handlers, Step Functions task handlers, auth helpers. | `domain`, `validator`, `optimizer`, `persistence`, `@aws-sdk/client-sfn`, `@aws-sdk/client-lambda` | React, DOM |
| **Frontend** | `apps/web` | React SPA, API client, dashboard, forms, import, CSV export. | `domain`, `validator`, React, Tailwind, `aws-amplify` (**`aws-amplify/auth` only**, for Cognito sign-in), icon library, fonts | `@aws-sdk/*` (direct), `persistence`, `backend`, `optimizer`. Exceptions: `src/auth/cognito.js` may import `Amplify` from the root of `aws-amplify`, because the library can be configured only there; the tests use the local backend. |
| **Infrastructure** | `infra/` | SAM template, state machine definition, deployment identity with the Amplify app, build, deployment and test scripts for AWS. | SAM / CloudFormation / ASL; its scripts and tests may import all packages | application runtime code |

Boundaries are enforced with ESLint **flat config** (`eslint.config.js`) using per-directory `no-restricted-imports` rules, plus explicit `dependencies` (`"0.1.0"` workspace versions across `@shaadi/*` packages) in each workspace `package.json`.

### 2.1 Extension Points (avoiding rewrites)

- **Hard constraints** are registered in `validator/src/constraints/index.js` as objects `{ id, codes, description, checkPlan(ctx) → Violation[], checkMove(ctx, move) → Violation|null }`, where `move` is `{ guestId, toTableId, tableGuestIds, availableWheelchairSeats? }`. Adding a constraint means adding one module plus tests; the optimizer calls the registry, never constraint-specific code, for move legality.
- **Soft preferences** are registered in `validator/src/preferences/index.js` as `{ id, defaultWeights, isApplicable(ctx), score(ctx) → [0,1] }`. Normalization (requirements §3.1) needs no change when a preference is added. *(M4 decision)* Incremental deltas are **not** registry `delta(state, move)` methods. They live in the optimizer's `state.js` as per-component accumulators that use the validator's arithmetic. The validator may not depend on optimizer state (§2), so this keeps the dependency direction intact and leaves `score(ctx)` as the single reference. Adding a preference therefore also needs one accumulator term in `optimizer/src/state.js`. The tests compare accumulated deltas against `scorePlan` (§8.7).
- **Persistence is replaceable**: the backend services depend on repository interfaces (JSDoc `@typedef` ports in `backend/src/ports.js`) that are injected when the application is put together (`createApi`, `createWorkflowTasks`, `createEventCleanup`). `@shaadi/persistence` implements them once, on a small table port with two adapters: DynamoDB and, for tests and local development, memory (`ADR-017`).
- **Workflow and cleanup are ports too**: `WorkflowStarter.start({ eventId, jobId })` and `CleanupRequester.request(eventId)`. `backend/src/aws/ports.js` implements them with Step Functions and an asynchronous Lambda call; `backend/src/local/` implements them in one process.
- **Physical seats**: seats are currently numbered `1..capacity` around a ring (adjacency = `seat ± 1 mod capacity`). A future `Table.seats[]` with coordinates can replace the ring adjacency function without changing assignments (`tableId`, `seatNumber`).

### 2.2 Development-Only Code

Some code must never be deployed: tests, scripts, the local backend and the table in memory. ESLint keeps it out of the deployed source folders (`packages/*/src`, `apps/web/src`), in addition to the module boundaries above.

| Deployed code must not import | Why |
| :--- | :--- |
| Packages of the root `devDependencies`: `vitest`, `fast-check`, `aws-sdk-client-mock`, `eslint`, `globals`, `esbuild`, `jsonata`, `yaml`, `vite`, Tailwind, Testing Library, `jsdom`, `playwright`, and the AWS clients that only the scripts in `infra/` need | They are for development. |
| Folders `test/`, `scripts/`, `fixtures/` | Code for tests and development. |
| `packages/backend/src/local/` | Its sign-in is not a real one, and its workflow ends with the process. The package does not export it either. |
| `createInMemoryTable` (only in `packages/backend/src`) | The data would be lost. |

- The ban covers `import`, `export … from` and `import()`.
- `packages/backend/src/local/`, tests and scripts are exempt from it, but keep the boundary of their module.
- A package or folder for development that is added later must be added to the two lists at the top of `eslint.config.js`.
- `packages/backend/test/unit/developmentBoundary.test.js` checks the rules in both directions: what they must refuse, and the runtime dependencies that they must allow. It also checks that every package declares exactly the packages that its source imports.
- `npm run build:lambda` checks the result: it fails if a bundle contains any of this code. For this, `packages/persistence` declares `"sideEffects": false`, so that esbuild can leave out the table in memory.

---

## 3. Monorepo & Planned Folder Structure

As of M7, the repository contains:
- root configuration;
- all workspace package manifests (`@shaadi/domain`, `@shaadi/validator`, `@shaadi/optimizer`, `@shaadi/persistence`, `@shaadi/backend`, `@shaadi/web`);
- `infra/`, and an unused `e2e/` placeholder;
- the complete `packages/domain`, `packages/validator`, `packages/optimizer`, `packages/persistence`, `packages/backend` and `apps/web` implementations and test suites.

```text
shaadi-seating-solver/
├── .gitignore
├── .env.example                    # settings of the local backend
├── README.md                       # for visitors of the public repository
├── LICENSE                         # MIT
├── SUBMISSION_WRITEUP.md, DEMO_SCRIPT.md  # hackathon submission
├── docs/screenshots/               # pictures for the README, with sample data only
├── PROJECT_CONTEXT.md
├── PROJECT_REQUIREMENTS.md
├── ARCHITECTURE.md
├── DEVELOPMENT_LOG.md
├── package.json                    # npm workspaces root + shared scripts
├── eslint.config.js                # ESLint flat config: module boundaries, development-only code, awaited fast-check assertions
├── vitest.config.js                # Vitest projects, one per package + dynamodb-local (only with DYNAMODB_LOCAL_ENDPOINT)
├── packages/
│   ├── domain/
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── index.js
│   │   │   ├── enums.js
│   │   │   ├── ids.js              # prefix_ULID + pure-JS SHA-256 import IDs
│   │   │   ├── canonicalize.js     # stable sort of entities for determinism
│   │   │   ├── inputValidity.js    # IV-01..IV-06
│   │   │   ├── utils.js            # capacity/demand summaries, grouping, ring adjacency
│   │   │   ├── models/             # index.js + weddingEvent, family, guest, relationship,
│   │   │   │                       # table, seatingPlan, seatAssignment, optimizationJob,
│   │   │   │                       # importJob, historyEntry
│   │   │   ├── sampleData/
│   │   │   │   └── wedding400.js   # generateSampleWedding({ seed }) — demo + benchmark fixture
│   │   │   └── errors.js
│   │   └── test/                   # enums, ids, models, inputValidity, canonicalize, utils,
│   │                               # wedding400, property/explanations
│   │                               # + fixtures/invalidAndInfeasible.js
│   ├── validator/                  # M3 complete
│   │   ├── package.json
│   │   ├── scripts/
│   │   │   └── measure-400.js      # 400-guest validator/scorer timing script
│   │   ├── src/
│   │   │   ├── index.js
│   │   │   ├── context.js          # buildValidationContext
│   │   │   ├── violations.js       # makeViolation, sortViolations, violationKey
│   │   │   ├── locks.js            # auditLockedAssignments
│   │   │   ├── feasibility.js      # F1–F8 + findGreedyConflictClique
│   │   │   ├── constraints/        # hc01..hc07 + registry (index.js)
│   │   │   ├── preferences/        # sp01..sp05 + normalize.js + registry (index.js)
│   │   │   ├── scorePlan.js
│   │   │   ├── validatePlan.js
│   │   │   └── validateAdjustment.js
│   │   └── test/
│   │       ├── helpers/            # builders; oracles (brute-force feasibility, HC-01..HC-07)
│   │       ├── unit/               # feasibility, wheelchairWarmDemand, constraints, preferences, validatePlan, validateAdjustment, performance
│   │       └── property/           # validator (valid plans, injected violations, scores, F1–F8),
│   │                               # arbitraryPlans (any plan, any locks)
│   ├── optimizer/                  # M4 complete
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── index.js            # optimizeSeating(), reoptimizeSeating() + public exports
│   │   │   ├── solve.js            # pipeline: feasibility → model → Phases 1–4 → postcondition
│   │   │   ├── options.js          # option resolution/validation, annealing defaults
│   │   │   ├── prng.js             # Mulberry32 + restart seed derivation
│   │   │   ├── model.js            # immutable index-based solver model (canonical input)
│   │   │   ├── state.js            # mutable solver state + incremental SP-01..SP-05 scoring
│   │   │   ├── legality.js         # fast pre-screen + constraint-registry confirmation
│   │   │   ├── constructive.js     # Phase 1: MRV greedy, repair, backtracking
│   │   │   ├── moves.js            # relocate, swap, family-block (P0); rotation (P2, not built)
│   │   │   ├── annealing.js        # Phase 2: calibration, acceptance, cooling
│   │   │   ├── seatAssigner.js     # Phase 3
│   │   │   ├── explainer.js        # Phase 4 explanations: tags + summary sentence
│   │   │   ├── explainPlan.js      # explainAssignments(): the same explanations for a stored plan (M5)
│   │   │   ├── planDiff.js
│   │   │   └── reoptimizer.js      # INCREMENTAL baseline prune/audit/retain
│   │   └── test/
│   │       ├── helpers/            # builders, solver harness, explanation oracle, scenarios
│   │       ├── unit/               # one file per module + end-to-end: optimizeSeating,
│   │       │                       # reoptimizeSeating, explanationCoverage
│   │       ├── property/           # fast-check properties + brute-force oracle
│   │       ├── determinism.test.js
│   │       └── benchmark/
│   │           └── wedding400.bench.js   # plain Node script (npm run bench:optimizer)
│   ├── persistence/                # M5 complete
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── index.js
│   │   │   ├── dynamoClient.js
│   │   │   ├── keys.js             # the only place that builds PK/SK
│   │   │   ├── table/
│   │   │   │   ├── actions.js      # the table port: reads, conditions and writes without DynamoDB syntax
│   │   │   │   ├── dynamoTable.js  # adapter: AWS SDK v3
│   │   │   │   └── inMemoryTable.js  # adapter for tests and local development only
│   │   │   ├── queries.js          # all pages of a query; pages with a cursor
│   │   │   ├── batchWriter.js      # 25-item chunks, UnprocessedItems retry, backoff + jitter
│   │   │   ├── transactions.js     # guards (<= 100 actions, no item twice), dataVersion bump, activation
│   │   │   └── repositories/       # entityStore.js (shared CRUD parts), index.js and one file each for
│   │   │                           # event, family, guest, relationship, table, plan, job, import, history
│   │   └── test/
│   │       ├── helpers/            # fixtures; fake DynamoDB HTTP endpoint for the real SDK client;
│   │       │                       # table definition; parts of one shared table (§13.4)
│   │       ├── contract/           # one contract for table and repositories, run on both adapters
│   │       ├── unit/               # SDK calls (aws-sdk-client-mock), batch writer, transactions, keys
│   │       ├── property/           # both adapters answer random operations alike
│   │       └── integration/        # the same contract on DynamoDB in AWS, and on DynamoDB Local (§13.4)
│   └── backend/                    # M5 complete, AWS entry points M6
│       ├── package.json
│       ├── scripts/
│       │   ├── dev-server.js       # npm run dev:backend
│       │   ├── smoke.js            # npm run smoke:backend
│       │   ├── smokeChecks.js      # its checks, shared with npm run smoke:aws
│       │   └── measure-400.js      # npm run measure:backend
│       ├── src/
│       │   ├── index.js            # createApi, createWorkflowTasks, createEventCleanup, createLogger, ...
│       │   ├── app.js              # puts services, router and tasks together
│       │   ├── config.js           # server-side limits
│       │   ├── errors.js           # HTTP-level errors
│       │   ├── ports.js            # repository, workflow and cleanup interfaces
│       │   ├── services/           # event, family, guest, relationship, table, import, optimization,
│       │   │                       # plan, adjustment, history services; optimizationWorkflow (the five
│       │   │                       # tasks), planReview, planActivation, historyEntries, eventAccess, ...
│       │   ├── validation/         # request bodies: fields, entities, events, imports, optimizer options
│       │   ├── handlers/
│       │   │   ├── http/
│       │   │   │   ├── router.js   # single entry point of the API (API Gateway payload format 2.0)
│       │   │   │   ├── query.js    # query parameters
│       │   │   │   └── routes/     # events, families, guests, relationships, tables,
│       │   │   │                   # imports, optimization, plans, history, health
│       │   │   ├── stepFunctions/
│       │   │   │   └── taskHandlers.js   # the five workflow tasks, one function each
│       │   │   └── async/
│       │   │       └── cleanupEvent.js   # P1
│       │   ├── aws/                # Lambda handlers (api, workflow, cleanup), ports, settings (M6)
│       │   ├── utils/              # auth, capReport, httpResponse, ids, logger
│       │   └── local/              # development only (§2.2): HTTP server, sign-in, workflow runner
│       └── test/
│           ├── helpers/            # test backend with reproducible IDs, small wedding
│           ├── api/                # one file per group of routes
│           ├── workflow/           # tasks, retries, outcome mapping
│           ├── aws/                # ports and settings of src/aws
│           ├── unit/
│           ├── integration/        # planner workflow, 400 guests, local server, failing database calls
│           └── property/           # random sequences of requests
├── apps/
│   └── web/
│       ├── package.json
│       ├── .env.example            # public settings
│       ├── index.html
│       ├── vite.config.js          # build, content security policy
│       ├── public/                 # icon
│       ├── src/                    # (§16)
│       │   ├── main.jsx            # chooses the sign-in, starts the app
│       │   ├── App.jsx             # routes
│       │   ├── config.js           # settings of the build
│       │   ├── index.css           # Tailwind theme: colors and fonts
│       │   ├── api/                # client.js (requests, errors, retries), seatingApi.js (routes)
│       │   ├── auth/               # Cognito, local sign-in for development, session
│       │   ├── state/              # data and running job of the open event, confirmations
│       │   ├── hooks/              # loading, actions, result of a plan
│       │   ├── lib/                # pure functions: who sits where, filters, changes, polling, CSV, texts
│       │   ├── components/         # ui, layout, events, guests, tables, floor, optimization, rsvp
│       │   └── pages/              # one file per screen
│       └── test/
│           ├── app/                # the whole app on the local backend
│           ├── helpers/
│           └── unit/               # API client, Cognito, pure functions, build
├── e2e/                            # unused placeholder; see infra/scripts/e2e-web.js
└── infra/
    ├── template.yaml               # AWS SAM: DynamoDB, Cognito, HTTP API, Lambdas, state machine, roles
    ├── samconfig.toml              # stack, region, tags
    ├── bootstrap/
    │   └── deployer.yaml           # deployment identity, permissions boundary (§11.4), Amplify app (§11.7)
    ├── statemachine/
    │   └── optimization-workflow.asl.json
    ├── scripts/                    # build-lambda, validate-policies, check-session, test-dynamodb-aws,
    │   │                           # smoke-aws, web-env, deploy-web, e2e-web, demo-event
    │   └── lib/                    # bundling, template reader, identity check, stacks, users, measurements
    ├── test/                       # template, IAM, state machine, bundles, application on replaced services
    └── dist/, .aws-sam/            # build output, not in Git
```

Tailwind 4 is configured in `src/index.css` through its Vite plugin; there is no `tailwind.config.js`. There is no `amplify.yml` either, because Amplify builds nothing (`ADR-023`).

---

## 4. Domain Models & Enumerations (`packages/domain`)

### 4.1 Enumerations
- `RSVP_STATUS`: `CONFIRMED | PENDING | DECLINED`
- `TABLE_ZONE`: `WARM | NEUTRAL | DRAFT_PRONE`
- `TABLE_SHAPE`: `ROUND | RECTANGLE | HEAD`
- `SLOT_TYPE`: `WHEELCHAIR | STANDARD` (derived: `seatNumber <= wheelchairSlots ⇒ WHEELCHAIR`)
- `RELATION_TYPE`: `CONFLICT | FRIEND`
- `FRIEND_PRIORITY`: `1 = NORMAL | 2 = HIGH | 3 = VERY_HIGH` (all soft)
- `OPTIMIZATION_MODE`: `FULL | INCREMENTAL`
- `JOB_STATUS`: `QUEUED | VALIDATING | RUNNING | VERIFYING | SUCCEEDED | INVALID_INPUT | INFEASIBLE | NO_SOLUTION_FOUND | FAILED`
- `PLAN_STATUS`: `STAGING | DRAFT | ACTIVE | ARCHIVED | ABANDONED`
- `TERMINATION_REASON`: `ITERATION_BUDGET | PLATEAU | SAFETY_TIMEOUT`
- `EVENT_STATUS`: `ACTIVE | DELETING`
- `IMPORT_STATUS`: `IN_PROGRESS | COMPLETED | PARTIAL_FAILURE`
- `HISTORY_ACTION`: `PLAN_GENERATED | PLAN_REOPTIMIZED | PLAN_ACTIVATED | MANUAL_MOVE | MANUAL_SWAP | SEAT_LOCK_TOGGLED | RSVP_UPDATED | DATA_IMPORTED`
- `EXPLANATION_TAG`: `LOCKED_BY_PLANNER | WARM_ZONE_REQUIRED | WHEELCHAIR_SEAT_ASSIGNED | FAMILY_COHESION | FRIEND_GROUP | PREFERRED_ZONE_MATCH | PRESERVED_FROM_PREVIOUS_PLAN | GENERAL_PLACEMENT`. The last one is the generic fallback (§8.6, `ADR-014`).

### 4.2 Identifiers
- Format `<prefix>_<ULID>` (`evt_`, `fam_`, `gst_`, `rel_`, `tbl_`, `pln_`, `job_`, `imp_`, `his_`). ULIDs sort chronologically.
- **Imported entities** get deterministic IDs: `<prefix>_x` + first 25 base32 chars of `SHA-256(eventId | entityType | externalId)`, so the same row can never create two entities (`ADR-011`).
- **Relationship ID**: `rel_<guestIdA>__<guestIdB>` with `guestIdA < guestIdB` (double underscore separator; ULIDs contain none).
- **Plan created by a job**: `pln_<jobULID>` — deterministic per job so Step Functions retries overwrite the same items.

### 4.3 Entities (JSDoc specification)

```js
/** @typedef {Object} WeddingEvent
 * @property {string} id                 // evt_...
 * @property {string} ownerId            // Cognito sub
 * @property {string} name
 * @property {string} eventDate          // ISO date
 * @property {string} venueName
 * @property {number} defaultTableCapacity
 * @property {'ACTIVE'|'DELETING'} status
 * @property {string|null} activePlanId
 * @property {number} dataVersion        // ++ on every guest/family/table/relationship change (ADR-010)
 * @property {number} planCounter        // allocates SeatingPlan.planNumber
 * @property {Object} optimizerDefaults  // { weights, budget: { restarts, iterationsPerRestart, incrementalIterations }, seed }
 * @property {number} version            // optimistic lock for event metadata edits
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} Family
 * @property {string} id                 // fam_...
 * @property {string} eventId
 * @property {string} name
 * @property {'BRIDE'|'GROOM'|'MUTUAL'|'OTHER'} side
 * @property {string} colorTag           // UI only; never the sole indicator (NFR-07)
 * @property {string|null} externalId
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} Guest
 * @property {string} id                 // gst_...
 * @property {string} eventId
 * @property {string} firstName
 * @property {string} lastName
 * @property {string|null} familyId
 * @property {'CONFIRMED'|'PENDING'|'DECLINED'} rsvpStatus
 * @property {boolean} requiresWheelchair
 * @property {boolean} requiresWarmSeating
 * @property {'WARM'|'NEUTRAL'|'DRAFT_PRONE'|null} preferredZone
 * @property {'NONE'|'VIP'|'HEAD_TABLE'} vipTier   // metadata only in MVP (OD-04)
 * @property {string} dietaryNotes
 * @property {string|null} externalId
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} Relationship      // one per unordered guest pair (IV-02)
 * @property {string} id                 // rel_<guestIdA>__<guestIdB>
 * @property {string} eventId
 * @property {string} guestIdA           // lexicographically smaller
 * @property {string} guestIdB
 * @property {'CONFLICT'|'FRIEND'} type
 * @property {1|2|3|null} priority       // FRIEND: 1|2|3; CONFLICT: null
 * @property {string} notes
 * @property {number} version            // M5 (ADR-016)
 * @property {string} createdAt
 * @property {string} updatedAt          // M5 (ADR-016)
 */

/** @typedef {Object} Table
 * @property {string} id                 // tbl_...
 * @property {string} eventId
 * @property {string} label
 * @property {number} capacity           // 1..30, includes wheelchairSlots
 * @property {number} wheelchairSlots    // seats 1..wheelchairSlots are WHEELCHAIR
 * @property {'WARM'|'NEUTRAL'|'DRAFT_PRONE'} zone
 * @property {'ROUND'|'RECTANGLE'|'HEAD'} shape
 * @property {number|null} positionX
 * @property {number|null} positionY
 * @property {string|null} externalId
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} SeatingPlan
 * @property {string} id                 // pln_...
 * @property {string} eventId
 * @property {number} planNumber
 * @property {'STAGING'|'DRAFT'|'ACTIVE'|'ARCHIVED'|'ABANDONED'} status
 * @property {'FULL'|'INCREMENTAL'} sourceMode
 * @property {string|null} parentPlanId  // baseline for INCREMENTAL
 * @property {string|null} jobId
 * @property {number} inputDataVersion   // event.dataVersion read before loading the snapshot
 * @property {Object} inputCounts        // { guests, confirmed, tables, relationships }
 * @property {number} expectedAssignmentCount
 * @property {string} optimizerVersion   // semver of packages/optimizer
 * @property {Object} solverRun          // { seed, budget, iterations, terminationReason, computeMs, deterministic }
 * @property {Object} scoreBreakdown     // { total, components: { SP-01: s|null, ... }, weights }
 * @property {Object} validationSummary  // { isValid, violationCount, confirmedCount, seatedCount, validatedAtDataVersion }; seatedCount: confirmed guests with a seat that exists
 * @property {Object|null} diffSummary   // { added, removed, moved, reseated, unchanged, unlockedDueToInvalidity, churnRate }
 * @property {number} version            // incremented by every manual adjustment (P1)
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} SeatAssignment
 * @property {string} planId
 * @property {string} eventId
 * @property {string} guestId
 * @property {string} tableId
 * @property {number} seatNumber         // 1..table.capacity
 * @property {'WHEELCHAIR'|'STANDARD'} slotType  // must match seatNumber (HC-07)
 * @property {boolean} isLocked          // only set via FR-11 (P1); default false
 * @property {Array<{code: string, message: string}>} explanations  // FR-13 (P1); code = EXPLANATION_TAG
 *   // optimizer output always has >= 1 entry (AC-14); [] stays valid for other or older data
 * @property {string|null} explanationSummary  // M5 (ADR-016): the reasons as one sentence (§8.6); default null
 * @property {string} updatedAt
 */

/** @typedef {SeatAssignment & { explanationSummary: string }} ExplainedSeatAssignment
 *   // defined in @shaadi/optimizer: the assignments of a SUCCEEDED result, whose summary is never empty
 */

/** @typedef {Object} OptimizationJob
 * @property {string} id                 // job_...
 * @property {string} eventId
 * @property {string} ownerId
 * @property {'FULL'|'INCREMENTAL'} mode
 * @property {string|null} baselinePlanId
 * @property {Object} options            // { seed, weights, budget, preserveLocked, activateOnSuccess }
 * @property {string} status             // JOB_STATUS
 * @property {Object|null} feasibilityReport  // capped at 64 KB (lists truncated with totals)
 * @property {number|null} inputDataVersion  // event.dataVersion that the report belongs to (ADR-010)
 *   // null before the check, and in jobs that were stored before this field existed
 * @property {Object|null} diagnostics   // NO_SOLUTION_FOUND details, capped at 64 KB
 * @property {string|null} resultPlanId
 * @property {string|null} errorCode
 * @property {string|null} errorMessage
 * @property {string|null} executionArn
 * @property {Object} timings            // { queuedAt, startedAt, finishedAt, computeMs }
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} ImportJob
 * @property {string} id                 // imp_... (client-supplied ULID for idempotent retries)
 * @property {string} eventId
 * @property {'IN_PROGRESS'|'COMPLETED'|'PARTIAL_FAILURE'} status
 * @property {Object} counts             // { requested, created, skippedExisting, failed } per entity type
 * @property {Array<{entityType: string, externalId: string, reason: string}>} failures  // capped at 200
 * @property {string|null} documentHash  // M5 (ADR-016): fingerprint of the document; never returned by the API
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** @typedef {Object} HistoryEntry       // immutable (P1)
 * @property {string} id                 // his_<ULID>
 * @property {string} eventId
 * @property {string|null} planId
 * @property {string} actorId            // Cognito sub or "SYSTEM_OPTIMIZER"
 * @property {string} action             // HISTORY_ACTION
 * @property {string} summary
 * @property {Object} details            // capped at 32 KB
 * @property {string} createdAt
 */
```

---

## 5. Amazon DynamoDB Single-Table Schema

- **Table**: `shaadi-seating-<stage>`; **billing** on-demand (`PAY_PER_REQUEST`); **PITR** enabled; default encryption at rest.
- **Keys**: `PK` (S), `SK` (S). **One GSI**: `GSI1` (`GSI1PK`, `GSI1SK`) for listing an owner's events.

**Status (M5)**: `packages/persistence` implements this section. Its DynamoDB adapter is tested with the real AWS SDK client, but only against test doubles: a fake HTTP endpoint that evaluates conditions, transactions, pages and limits, and `aws-sdk-client-mock`. **Since 2026-12-19 it is also verified against DynamoDB in AWS** (§13.4). The table is defined in `infra/template.yaml` and deployed.

### 5.1 Entity Keys

| Entity | `PK` | `SK` | `GSI1PK` | `GSI1SK` |
| :--- | :--- | :--- | :--- | :--- |
| WeddingEvent | `EVENT#<eventId>` | `METADATA` | `OWNER#<ownerId>` (removed when `DELETING`) | `EVENT#<createdAt>#<eventId>` |
| Family | `EVENT#<eventId>` | `FAMILY#<familyId>` | — | — |
| Guest | `EVENT#<eventId>` | `GUEST#<guestId>` | — | — |
| Relationship | `EVENT#<eventId>` | `REL#<guestIdA>#<guestIdB>` | — | — |
| Table | `EVENT#<eventId>` | `TABLE#<tableId>` | — | — |
| SeatingPlan | `EVENT#<eventId>` | `PLAN#<planId>` | — | — |
| SeatAssignment | `PLAN#<planId>` | `ASSIGN#<guestId>` | — | — |
| OptimizationJob | `EVENT#<eventId>` | `JOB#<jobId>` | — | — |
| ImportJob | `EVENT#<eventId>` | `IMPORT#<importId>` | — | — |
| HistoryEntry | `EVENT#<eventId>` | `HISTORY#<historyId>` | — | — |

**Changes from the Task 1 design** (`ADR-002` revised): the second GSI and the guest/plan/job GSI keys were removed. Every per-event access pattern is a base-table `GetItem`/`Query` within one partition (≤ ~2 000 small items), which supports **strongly consistent reads**; GSIs only support eventually consistent reads (verified, AWS docs). Guest filtering by RSVP/family and assignment-by-table grouping are done in memory after one query. Job SK changed from `JOB#<createdAt>#<jobId>` to `JOB#<jobId>` so polling is a strongly consistent `GetItem` (job ULIDs still sort chronologically).

### 5.2 Access Patterns

| # | Pattern | Operation | Consistency |
| :--- | :--- | :--- | :--- |
| 1 | List my events | `Query GSI1 GSI1PK = OWNER#<sub>` | Eventually consistent (acceptable: UI navigates to a newly created event by ID) |
| 2 | Get event | `GetItem EVENT#id / METADATA` | Strong |
| 3 | Load seating snapshot | `GetItem` event (read `dataVersion` **first**), then 4 parallel `Query` on `PK = EVENT#id` with `SK begins_with` `FAMILY#`, `GUEST#`, `REL#`, `TABLE#` (paginate on `LastEvaluatedKey`), then the event once more (§5.3) | Strong |
| 4 | List plans / jobs / imports / history | `Query` with `SK begins_with PLAN#` / `JOB#` / `IMPORT#` / `HISTORY#` (history: `ScanIndexForward=false`, `Limit`) | Strong (plans/jobs), eventual acceptable for history |
| 5 | Poll job | `GetItem EVENT#id / JOB#jobId` | **Strong** |
| 6 | Load plan assignments | `Query PK = PLAN#planId` | Strong |

Per-prefix queries (pattern 3) keep snapshot loading independent of how many plans, jobs and history entries accumulate in the event partition.

### 5.3 Optimistic Locking & Concurrency

- **Create**: `ConditionExpression: attribute_not_exists(PK)`.
- **Update**: `ConditionExpression: version = :expected`, `SET version = version + 1`. The Task 1 condition `attribute_not_exists(version) OR version = :expected` was removed because it allowed blind writes to items missing a version.
- `ConditionalCheckFailedException` / `TransactionCanceledException` with a `ConditionalCheckFailed` reason → `ConflictError` → HTTP `409 VERSION_CONFLICT` (response includes the current version).
- **Data version (`ADR-010`)**: every write that changes seating input (guest, family, table, relationship) runs in one `TransactWriteItems` together with `UPDATE EVENT METADATA SET dataVersion = dataVersion + 1` (condition `status = ACTIVE`). Plans record `inputDataVersion`; a plan is **stale** when `inputDataVersion < event.dataVersion`.
- **Snapshot consistency**: the loader reads `dataVersion` *before* querying entities. Any concurrent write bumps `dataVersion` after or atomically with its entity write, so a snapshot can only be labelled with an equal-or-older version — never newer — and is therefore never wrongly considered fresh. *(M5)* The loader also reads the event again afterwards. If `dataVersion` has moved on, it starts over, up to 4 times, and then answers `409`. So a snapshot always shows one state of the event.
- **Plan mutations** (`P1` manual adjustments) all condition on `plan.version`, serializing edits per plan; this is what protects `HC-07` seat uniqueness, since seats are not separate key items.

### 5.4 Transaction Catalogue

Verified limits: `TransactWriteItems` ≤ **100 actions**, ≤ **4 MB** aggregate, **no two actions on the same item**. All transactions below stay far under these limits.

| Operation | Actions | Max actions |
| :--- | :--- | :--- |
| Create or update a guest | guest + event `dataVersion` update + `ConditionCheck` family exists + history (RSVP change) | 4 |
| Delete a guest | guest + ≤ 97 relationships + event (condition `dataVersion` unchanged since the list was read) | 99 |
| Create or update a family | family + event | 2 |
| Change the members of a family | ≤ 50 guests + event + `ConditionCheck` family | 52 |
| Delete a family | family + ≤ 97 guests that lose their `familyId` + event (condition as above) | 99 |
| Create a relationship | relationship + event + 2 × `ConditionCheck` guest exists | 4 |
| Update or delete a relationship | relationship + event | 2 |
| Create or update a table | table + event | 2 |
| Delete a table | table + event (condition `activePlanId`) + `ConditionCheck` active plan `version`, so that no guest is seated there meanwhile | 3 |
| Batch RSVP (`FR-16`) | ≤ 50 guest updates or checks (each conditioned on `version`) + event `dataVersion` update + history put | 52 |
| Create a job | job put + `ConditionCheck` event `ACTIVE` | 2 |
| Stage a plan header | event `planCounter` update + plan put | 2 |
| Activate a plan | event update (`activePlanId`, condition `dataVersion = :validatedVersion AND activePlanId = :previous`) + new plan `DRAFT`/`ARCHIVED → ACTIVE` (condition `version`) + previous plan `ACTIVE → ARCHIVED` + history put | 4 |
| Finalize a job | job → terminal status + **either** `ConditionCheck` plan `status = DRAFT` (no activation) **or** the activation actions, whose plan update carries that same condition (a plan item is never targeted twice) + 1–2 history entries | 6 |
| Manual move, swap or lock (`P1`) | plan `version` update + `ConditionCheck` event `dataVersion` + history + every changed assignment: the moved guests, and everybody at the (at most two) tables whose explanation changed | 63 |
| Import: begin / resume / finish | import + event `dataVersion` (+ history when it finishes) | 3 |

Creating, updating and marking an event for deletion, and each status change of a job or of a staged plan, are single conditional writes.

`transactions.js` asserts the action count (`<= 100`) and the no-duplicate-item rule before calling DynamoDB.

### 5.5 Staged Plan Persistence & Activation (`ADR-008`)

A plan has ~400 assignment items, which cannot be written in one transaction. Plans are therefore written in stages, and only a verified, complete plan can be activated:

1. **Stage header** (`OptimizeAndStagePlan`): `PutItem` plan `status = STAGING`, `expectedAssignmentCount = N`, `inputDataVersion`, `jobId`. Condition: `attribute_not_exists(PK) OR status = STAGING` (idempotent on retry).
2. **Write assignments**: `BatchWriteItem` into `PK = PLAN#planId` in chunks of 25 with the batch-writer retry policy (§5.6). Items are deterministic (`ASSIGN#guestId`), so retries overwrite rather than duplicate. Each item also stores the optimizer's `explanationSummary` (§8.6).
3. **Verify** (`VerifyStagedPlan`): strongly consistent `Query PLAN#planId`; require exactly `N` items; reload the current snapshot; check `IV-*` and run `validatePlan`. On success: `UpdateItem status STAGING → DRAFT` (condition `status = STAGING`), set `validationSummary.validatedAtDataVersion`. On failure: `status → ABANDONED`.
4. **Activate** (job finalization with `activateOnSuccess`, or `POST /plans/{planId}/activate`): the service reloads the current snapshot and plan and checks, in this order (`ADR-018`):
   1. status `DRAFT`, or `ARCHIVED` with `restoreArchived: true` → otherwise `409 PLAN_NOT_ACTIVATABLE`;
   2. `planVersion`, if the request names it → otherwise `409 VERSION_CONFLICT`;
   3. all seats are stored → otherwise `409 PLAN_NOT_ACTIVATABLE`;
   4. valid event data and no hard-constraint violation → otherwise `422`;
   5. not stale, or `acceptStale: true` → otherwise `409 PLAN_STALE`.

   Then it executes the activation transaction (§5.4), conditioned on the `dataVersion` it validated against and on the expected previous `activePlanId`. Activating the active plan again answers `200` and writes nothing.

The header is written again on a retry (condition: still `STAGING`), and seats that an earlier attempt left behind are deleted. Steps 2 and 3 can fail in between, so staging is **repeatable, not atomic**; what makes it safe is that nobody can see or activate the plan before step 3.

`STAGING` and `ABANDONED` plans are never returned with assignments, never activatable (`409 PLAN_NOT_ACTIVATABLE`) and never shown as current. Abandoned plans remain until event deletion; automated garbage collection is `P2`.

### 5.6 Batch Writer Policy (`batchWriter.js`)

Verified `BatchWriteItem` facts: ≤ **25** put/delete requests and ≤ **16 MB** per call; individual puts/deletes are atomic but **the batch as a whole is not**; failed requests are returned in `UnprocessedItems`; conditions are **not** supported; the same item cannot be put and deleted in one call; AWS recommends exponential backoff.

- Chunk into ≤ 25 requests; reject duplicate keys within a chunk.
- Resend only `UnprocessedItems`, with exponential backoff and full jitter: base 50 ms, factor 2, cap 2 s, max 8 attempts per chunk.
- Throttling errors raised by the SDK are retried by the SDK's standard retry strategy; the writer's own retries cover `UnprocessedItems`.
- After the final attempt, return `{ written, failedKeys }` — never throw away the failure list. Callers decide: plan staging throws `PartialWriteError` (Step Functions retries the idempotent task, §11.3); import records failures.
- Because there are no conditions, batch writes are used only where overwriting is safe: deterministic plan-assignment items, create-only import items pre-filtered against existing keys, and deletes during cleanup.

### 5.7 Bulk Import (BatchWriteItem)

`POST /api/v1/events/{eventId}/import` (body ≤ 1 MB; ≤ 500 guests, ≤ 200 families, ≤ 200 tables, ≤ 2 000 relationships per request; relationships reference guests by `externalId`):

1. **Idempotency**: the client supplies `importId` (ULID). The stored import also keeps a hash of the document. The same ID with another document → `409 IMPORT_ID_REUSED`. If the import is `COMPLETED`, return the stored result (`200`). If it is `IN_PROGRESS` or `PARTIAL_FAILURE`, continue (resume).
2. **Validate** the whole document (`IV-01`..`IV-06`, referential integrity within the document and against existing data, limits of the event). Any validation error → `422` with up to 200 row-level errors; nothing is written.
3. **Duplicate prevention**: compute deterministic IDs from `externalId`; entities that already exist are **skipped** (`skippedExisting`), never overwritten. Import is **create-only** (upsert is out of scope).
4. **Begin** (or resume): one transaction stores the import as `IN_PROGRESS` and bumps `dataVersion`, so that a job that loads half of the import is stale from the start.
5. **Write** in dependency order (families → tables → guests → relationships) via the batch writer. A row whose family or guest could not be written is not written either (`DEPENDENCY_FAILED`).
6. **Finish**: one transaction updates the import (`COMPLETED` or `PARTIAL_FAILURE` with capped `failures`), bumps `dataVersion` again and writes the history entry `DATA_IMPORTED` (`P1`).
7. **Response**: `200` with counts when fully successful, `207` with failures otherwise. **Recovery**: re-submitting the same request writes only the missing entities.

`POST /import/sample` runs the same steps with the sample wedding. Its import ID follows from the event and the seed, so a second click does nothing.

Partially imported data is visible only as ordinary entities; because `dataVersion` changes at the end, any plan computed during an import is stale and is re-validated before activation (§5.3, §5.5).

### 5.8 Event Deletion (`P1`)

1. `DELETE /events/{eventId}` → transaction: set `status = DELETING`, remove `GSI1PK/GSI1SK` (the event disappears from listings immediately). Returns `202`.
2. The API invokes `CleanupEventFunction` **asynchronously** (Lambda async invocation retries failures automatically). It queries each plan partition and the event partition and deletes items via the batch writer, deleting `METADATA` last. It looks again until nothing is left, because a job that is still running may add records.
3. Cleanup is idempotent and resumable; a repeated `DELETE` on a `DELETING` event re-triggers it. All other routes return `404` for `DELETING` events; jobs and imports for them are rejected.

---

## 6. REST API Contracts (`/api/v1`)

All routes except `GET /api/v1/health` require `Authorization: Bearer <Cognito JWT>`; every event-scoped route verifies `event.ownerId === callerSub` (`403` otherwise) and `event.status = ACTIVE` (`404` otherwise). Implemented in M5 (`createApi`), deployed and verified in M6 (§13.5).

### 6.1 Error Envelope
```json
{
  "error": {
    "code": "HARD_CONSTRAINT_VIOLATION",
    "message": "Manual move violates 1 hard constraint.",
    "details": [
      { "constraintId": "HC-02", "message": "gst_12 conflicts with gst_89 at Table 04.", "tableId": "tbl_04", "guestIds": ["gst_12", "gst_89"] }
    ],
    "requestId": "req_9f8a7b6c"
  }
}
```
| Status | Codes |
| :--- | :--- |
| `400` | `MALFORMED_REQUEST` (no JSON object, unreadable path) |
| `401` / `403` | `UNAUTHENTICATED` / `FORBIDDEN` (event of somebody else) |
| `404` | `NOT_FOUND` (unknown, deleted or malformed ID), `ROUTE_NOT_FOUND` |
| `405` / `413` | `METHOD_NOT_ALLOWED` / `PAYLOAD_TOO_LARGE` (64 KB; import 1 MB) |
| `409` | `VERSION_CONFLICT`, `DUPLICATE`, `PLAN_NOT_ACTIVATABLE`, `PLAN_STALE`, `PLAN_NOT_REVIEWABLE`, `PLAN_NOT_ADJUSTABLE`, `SEAT_LOCKED`, `TABLE_IN_ACTIVE_PLAN`, `IMPORT_ID_REUSED` |
| `422` | `INPUT_INVALID` (`details`: one entry per problem, with `code` and `field`), `HARD_CONSTRAINT_VIOLATION` (`details`: the violations) |
| `500` | `INTERNAL_ERROR`, without internals; the log has them under the `requestId`. `WORKFLOW_START_FAILED` with the `jobId`. |

`200`, `201`, `202` (accepted, work goes on), `204` (deleted) and `207` (import with missing rows) report success. Unknown fields and query parameters are errors (`422`), so that a typing mistake is not ignored silently.

### 6.2 Endpoints

All paths below `/events` are relative to `/events/{eventId}`.

| Group | Method & path | Purpose and contract | Priority |
| :--- | :--- | :--- | :--- |
| Health | `GET /health` | Liveness (no sign-in) → `{ status: 'ok' }` | P0 |
| Events | `GET /events` | My events, newest first → `{ events, nextCursor }` | P0 |
| | `POST /events` | `{ name, eventDate, venueName?, defaultTableCapacity?, optimizerDefaults? }` → `201 { event }` | P0 |
| | `GET /events/{eventId}` | → `{ event, counts }`; `event` has `activePlanId` and `dataVersion` | P0 |
| | `PATCH /events/{eventId}` | `{ version, ... }` → `{ event }`. Does not make plans stale. | P0 |
| | `DELETE /events/{eventId}` | → `202 { eventId, status: 'DELETING' }`, cleanup in the background; repeatable | P1 |
| | `GET …/summary` | → `{ summary }`: guests by status and need, seats by zone, relationships, active plan | P0 |
| Families | `GET …/families?side=&search=`, `POST …/families` | List, create | P0 |
| | `GET`, `PATCH`, `DELETE …/families/{familyId}` | `GET` includes the members; `DELETE` unlinks them (≤ 97) | P0 |
| | `POST …/families/{familyId}/members` | Add and remove up to 50 guests, all or nothing; each with its `version` | P0 |
| Guests | `GET …/guests?rsvpStatus=&familyId=&requiresWheelchair=&requiresWarmSeating=&search=` | → `{ guests }`; `familyId=none` finds guests without a family | P0 |
| | `POST …/guests` | → `201 { guest }`; without `rsvpStatus` the guest is `CONFIRMED` | P0 |
| | `GET`, `PATCH …/guests/{guestId}` | `PATCH` needs `version` | P0 |
| | `POST …/guests/rsvp` | **Atomic batch RSVP** `{ updates: [{ guestId, rsvpStatus, version }] }`, ≤ 50 → `{ guests, impact }`; `impact` names the seats that the active plan holds in vain and the guests it does not seat | P0 |
| | `DELETE …/guests/{guestId}` | Deletes the guest with all relationships (≤ 97, otherwise `422`) → `204` | P0 |
| Relationships | `GET …/relationships?guestId=&type=`, `POST …/relationships` | `POST` normalizes the pair; `409 DUPLICATE` if it already has a relationship | P0 |
| | `GET`, `PATCH`, `DELETE …/relationships/{relationshipId}` | `PATCH`: `type`, `priority`, `notes`; the two guests cannot be changed | P0 |
| Tables | `GET …/tables?zone=`, `POST …/tables` | Without `capacity`, the event's `defaultTableCapacity` is used | P0 |
| | `GET`, `PATCH`, `DELETE …/tables/{tableId}` | `DELETE` → `409 TABLE_IN_ACTIVE_PLAN` if guests are seated there, unless `?force=true` | P0 |
| Import | `POST …/import` | JSON import (§5.7) → `200`/`207 { import }` | P0 |
| | `POST …/import/sample` | `{ seed?, importId? }`: the 400-guest sample wedding → `200`/`207 { import }` | P0 |
| | `GET …/imports/{importId}` | Import status | P0 |
| Optimization | `POST …/feasibility` | `{ preserveLocked? }` → `{ inputDataVersion, report }`; computed at once, nothing is stored | P0 |
| | `POST …/optimize` | Start a `FULL` job: `{ seed?, weights?, budget?, preserveLocked?, activateOnSuccess? }` → `202 { job }`. The active plan, if any, provides locks and the difference. | P0 |
| | `POST …/reoptimize` | Start a job: the same options and `{ mode?: 'INCREMENTAL'\|'FULL', baselinePlanId? }` (default: `INCREMENTAL` from the active plan) → `202 { job }`. Without a usable baseline `422`: `BASELINE_REQUIRED`, `UNKNOWN_PLAN_REFERENCE`, `BASELINE_NOT_USABLE` | P0 |
| | `GET …/jobs`, `GET …/jobs/{jobId}` | List newest first; poll one job (strongly consistent) | P0 |
| Plans | `GET …/plans?status=` | Verified plans without seats, newest first, with `isStale` | P0 |
| | `GET …/plans/active`, `GET …/plans/{planId}` | → `{ plan, assignments }`; `assignments` is `null` for `STAGING` and `ABANDONED` | P0 |
| | `GET …/plans/{planId}/assignments` | → `{ planId, planVersion, assignments }` | P0 |
| | `GET …/plans/{planId}/diff?baselinePlanId=` | `PlanDiff` with details (§8.6) against the plan it was derived from, or another one | P0 |
| | `POST …/plans/{planId}/validate` | Validate against the current data → `isValid`, `isStale`, `isComplete`, `violations`, `scoreBreakdown`; nothing is stored | P0 |
| | `POST …/plans/{planId}/activate` | `{ planVersion?, acceptStale?, restoreArchived? }` → `{ plan }` (§5.5) | P0 |
| | `POST …/plans/{planId}/adjustments` | `{ type: 'MOVE', guestId, toTableId, toSeatNumber }`, `{ type: 'SWAP', guestIdA, guestIdB }` or `{ type: 'TOGGLE_LOCK', guestId, isLocked? }`, each with `planVersion` (§10.3) | P1 |
| History | `GET …/history` | Newest first → `{ entries, nextCursor }` | P1 |

- **Pages**: events, plans, jobs and history take `limit` (default 50, at most 100) and `cursor`. The status filter of plans works within a page, so a page can be short; only `nextCursor: null` means the end. Guests, families, tables and relationships come completely (at most 1 000, 500, 200 and 5 000 per event).
- **Changes**: `PATCH` needs the `version` that the client has seen. A request that changes nothing answers `200` and writes nothing, so the data version stays.
- **Imported IDs**: creating a record with an `externalId` gives it the same ID as an import would (`ADR-011`), so neither can duplicate the other.
- **Job outcomes are not errors**: a job that ends as `INFEASIBLE`, `NO_SOLUTION_FOUND` or `INVALID_INPUT` is read with `200`. `feasibilityReport`, `diagnostics` and `errorCode` explain it. Warnings are in `diagnostics.warnings`.
- **Bounds**: `budget` values are reduced to the server maxima (10 restarts, 500 000 iterations per restart, 200 000 incremental and plateau iterations, 20 000 repair steps). Clients cannot set the safety timeout. All routes are designed for p95 latency `< 3 s`; no request runs the optimizer.

### 6.3 Layers of the Backend

| Layer | Responsibility |
| :--- | :--- |
| `handlers/http/router.js` | Route, caller, body size and JSON, error → response, one log line per request. Knows no use case. |
| `handlers/http/routes/*` | One line per route: which service function gets which input, and the success status. |
| `services/*Service.js` | One use case per function: access to the event, input checks, reading, deciding, one write. |
| `services/optimizationWorkflow.js` | The five workflow tasks (§11.3). `handlers/stepFunctions/taskHandlers.js` adds ID checks and logs. |
| `services/planReview.js`, `planActivation.js` | The only place where stored plans are judged and cleared for activation; used by verification, activation, validation and adjustment. |
| `validation/*` | Turn request bodies into known fields, with the `IV-*` rules of the domain. |
| Repositories (`@shaadi/persistence`) | Conditions and transactions (§5). They return domain objects and domain errors. |

Everything that a response needs is read **before** the write. If a read failed afterwards, the client would get an error although the change was saved.

---

## 7. Constraint Validation (`packages/validator`)

### 7.1 `checkFeasibility` — Sound Necessary Conditions

Runs on the canonical snapshot after `IV-*` validation. Locked assignments (re-optimization) are pre-placed first and their seats removed from the capacities below; a locked non-wheelchair guest in a wheelchair seat reduces that table's available wheelchair seats. Notation over **confirmed, not-yet-placed** guests: `W` = wheelchair, `H` = warm-required, `WH` = both, `W\WH` = wheelchair only. `cap(X)`, `wc(X)` = available seats / wheelchair seats over table set `X`; `Warm`, `NonWarm` = table sets by zone.

| Check | Condition (violation ⇒ **proven** `INFEASIBLE`) |
| :--- | :--- |
| `F1` Total seats | `confirmed ≤ cap(all)` |
| `F2` Wheelchair seats | `|W| ≤ wc(all)` |
| `F3` Warm seats | `|H| ≤ cap(Warm)` |
| `F4` Warm wheelchair seats | `|WH| ≤ wc(Warm)` |
| `F5` Warm seats incl. wheelchair overflow | `|H| + min(max(0, |W\WH| − wc(NonWarm)), max(0, wc(Warm) − |WH|)) ≤ cap(Warm)` — wheelchair-only guests who cannot fit in non-warm wheelchair seats must use warm wheelchair seats, consuming warm capacity. At most as many can do so as warm wheelchair seats are left. This replaces the vague Task 1 "wheelchair-to-warm isolation" rule. |
| `F6` Conflict clique | A clique of mutually conflicting confirmed guests found by a deterministic greedy search has size `> number of tables`. |
| `F7` Warm conflict clique | A clique within `H` has size `> |Warm tables|`. |
| `F8` Wheelchair conflict clique | A clique within `W` has size `> number of tables with wc ≥ 1`. |

`F1`–`F5` are **exact** for the capacity/zone/wheelchair counting sub-problem when there are no conflicts (within a zone class, any count-feasible distribution can be realised table by table). They stay exact around valid locks, because only the free seats count. Tests confirm this against a brute-force solver (§13): on all 23 940 conflict-free instances with at most 2 tables of up to 3 seats and at most 5 guests, and on random instances with up to 3 tables and 7 guests, with and without locks. Whenever `F3` fails, `F5` fails too; `F3` is kept because it names the simpler cause. `F6`–`F8` are sound (a found clique is a real proof) but incomplete (not finding one proves nothing).

**`F4` and `F5` are different questions.** `F4` counts guests who need a wheelchair seat **and** warmth. `F5` counts the seats at `WARM` tables that will be taken: by everybody who needs warmth, and by wheelchair users without that need whose last free wheelchair seat is at a `WARM` table. `preferredZone` counts in neither. A wheelchair user for whom no wheelchair seat is left anywhere belongs to `F2` or `F4`, so `F5` leaves them out; without a guest who needs warmth, `F3`–`F5` never fail. The limit `wc(Warm) − |WH|` changes the number only when `F2` or `F4` fails, so it never changes the verdict.

**Warnings** (non-blocking): `PENDING_DEMAND_EXCEEDS_SPARE` (emitted per category `SEATS`, `WARM_SEATS`, `WHEELCHAIR_SEATS` when spare ≥ 0 and pending demand exceeds spare), `HIGH_CONFLICT_DEGREE` (confirmed guests with confirmed-conflict degree ≥ `tables.length`), `WARM_PREFERENCE_DEMAND_EXCEEDS_SUPPLY`, `NO_CONFIRMED_GUESTS`.

If `IV-*` validation fails, returns `{ outcome: 'INVALID_INPUT', feasible: false, inputErrors, checks: [], blockers: [], warnings: [], stats: null }`. Otherwise returns `{ outcome: 'FEASIBLE'|'INFEASIBLE', feasible, inputErrors: [], checks: [{ check, status: 'PASSED'|'FAILED', required, available, deficit, message, guestIds?, largestCliqueSize? }], blockers: [{ check, required, available, deficit, guestIds? }], warnings, stats }`.

### 7.2 `validatePlan({ snapshot, assignments, mode?, weights?, baselineAssignments? })`

Builds a canonical `ValidationContext` (callers pass an IV-valid snapshot) and runs every registered hard constraint (`HC-01`..`HC-07`) in `O(G + T + C + A)` with hash maps, returning `{ isValid, violations[], violationCounts, scoreBreakdown }`. Each violation is `{ constraintId, code, message, guestIds[], tableId, seatNumber }` sorted deterministically. It is the single source of truth used by the optimizer postcondition, `VerifyStagedPlan`, plan activation, `/validate` and manual adjustments.

**Malformed entries**: a `null` entry, or one without a guest or table ID, is reported as `UNKNOWN_REFERENCE` (`HC-07`) in the plan and ignored in the baseline. Input order never shows in the result (`NFR-03`), not even when a malformed plan contains a guest twice at the same table and seat.

### 7.3 `validateAdjustment({ snapshot, assignments, adjustment, mode?, weights?, baselineAssignments? })` (`P1`)

Accepts `MOVE` (`{ type: 'MOVE', guestId, toTableId, toSeatNumber }`), `SWAP` (`{ type: 'SWAP', guestIdA, guestIdB }`), or `TOGGLE_LOCK` (`{ type: 'TOGGLE_LOCK', guestId, isLocked? }`). Checks lock and input errors (`UNKNOWN_ADJUSTMENT_TYPE`, `MISSING_FIELD`, `GUEST_NOT_ASSIGNED`, `GUEST_ASSIGNMENT_AMBIGUOUS`, `GUEST_LOCKED`, `SEAT_LOCKED`, `SAME_GUEST`), applies the change to a canonical copy, and runs full `validatePlan` before/after (measured at `1.699 ms` median on 400 guests, making table-local incremental validation unnecessary). Returns `{ isValid, errors, violations, introducedViolations, assignments, affectedTableIds, scoreBreakdown }`.

**Explanations are not updated**: the returned `assignments` still carry the `explanations` and the `explanationSummary` from before the adjustment. These can now be wrong for the guests who moved, and for their family and friends at the tables involved. The adjustment service of the backend (`FR-11`, §10.3) therefore rebuilds them with the optimizer's `explainAssignments` before it stores the result.

---

## 8. Seating Optimization (`packages/optimizer`)

Implemented in M4. `solve.js` runs the pipeline: feasibility pre-check → canonical solver model → Phase 1 → Phase 2 → Phase 3 → Phase 4 → `validatePlan` postcondition.

### 8.1 Guarantees and Non-Guarantees
- **Valid output**: every `SUCCEEDED` result has passed `validatePlan` (all `HC-01`..`HC-07`) as a postcondition. If it fails, the optimizer throws `InternalInvariantError` and returns nothing.
- **No silent drops**: a `SUCCEEDED` plan seats every confirmed guest exactly once. If construction cannot seat everyone, the outcome is `NO_SOLUTION_FOUND` and no partial plan is returned.
- **No optimality claim**: results are heuristic: valid, but possibly suboptimal.
- **Outcome classification** (`OPTIMIZER_OUTCOME`):

  | Outcome | When | Evidence in the result |
  | :--- | :--- | :--- |
  | `INVALID_INPUT` | Stored data fails `IV-*`. | `inputErrors` |
  | `INFEASIBLE` | Proven by `F1`–`F8`, before any search. | `blockers` |
  | `NO_SOLUTION_FOUND` | Construction, repair and bounded backtracking failed, whether or not the search was exhaustive. Never reported as `INFEASIBLE` (`ADR-013`). | `diagnostics`, including `searchCompleted` |
  | `SUCCEEDED` | A valid plan was found. | `assignments`, scores |

  `FAILED` is a job-level status that the backend owns (M5). Invalid *caller options* (seed, budget, annealing parameters, …) are programming errors, not `INVALID_INPUT`: they throw `InputValidationError` with `{ code: 'INVALID_OPTIMIZER_OPTION', field, message }` details.
- **Pure**: no I/O and no `Date.now()`/`Math.random()`. The only clock is the injected `options.now()` (default `performance.now`), and it is used only for timings and the safety timeout. A source-hygiene test enforces this.

### 8.2 Determinism and Budgets (`ADR-009`)
- **Canonicalization**: `canonicalizeSnapshot` and `canonicalizeAssignments` sort the input by ID. The solver model (`model.js`) is index-based over these sorted arrays, so input order cannot affect results.
- **PRNG**: Mulberry32 (`prng.js`). Restart `r` uses `deriveRestartSeed(seed, r) = (seed + r × 0x9E3779B9) mod 2^32`. The seed comes from `options.seed`, else `event.optimizerDefaults.seed`, else `20261218`; it must be an integer in `0..2^32−1`.
- **Budget**: resolved from `options.budget`, else `event.optimizerDefaults.budget`, else `DEFAULT_OPTIMIZER_BUDGET`. Defaults (`OD-01`, kept after the M4 calibration):

  | Field | Default |
  | :--- | :--- |
  | `restarts` | 3 |
  | `iterationsPerRestart` | 150 000 |
  | `incrementalIterations` | 40 000 |
  | `plateauIterations` | 25 000 |
  | `maxRepairSteps` | 2 000 |

  `FULL` runs `restarts` restarts of `iterationsPerRestart` iterations each. `INCREMENTAL` runs one restart of `incrementalIterations`. A restart also stops on **plateau**: `plateauIterations` consecutive iterations without a new best score (an improvement greater than `1e-9`). Iterations are counted, not timed.
- **Termination reason**: `SAFETY_TIMEOUT` if the timeout fired; `PLATEAU` if every restart ended on the plateau rule; otherwise `ITERATION_BUDGET`.
- **Safety timeout** (a non-deterministic backstop): `safetyTimeoutMs` is `60000` for `FULL` and `20000` for `INCREMENTAL`, checked every 1 024 iterations. If it fires:
  - the remaining restarts are skipped;
  - the best valid state so far is returned, with `terminationReason = SAFETY_TIMEOUT` and `solverRun.deterministic = false`;
  - a `SAFETY_TIMEOUT` warning is added.
- **Scope of determinism**: same canonical input, seed, options, `optimizerVersion` (`0.1.0`) and Node.js major version. Wall-clock fields (`solverRun.computeMs`, `stats.timings`) are excluded; tests pin them with an injected clock. `Math.exp` may differ across JavaScript engines. Verified: a repeated run, shuffled input arrays and a separate Node.js process all give deep-equal results (§13, Layer 7).

### 8.3 Phase 1 — Constructive Initialization (Most-Constrained-First)
1. **Base state**: valid locks (from `auditLockedAssignments`) are pinned, each confirmed through the constraint registry. In `INCREMENTAL` mode the retained baseline assignments are added (§9).
2. **Static priority** (`model.staticRank`), in this order:
   1. class: wheelchair + warm, then wheelchair, then warm, then unconstrained;
   2. conflict degree, highest first;
   3. family size, largest first;
   4. family;
   5. guest ID.
3. **Greedy pass with dynamic minimum-remaining-values (MRV)**: repeatedly take the unplaced guest with the fewest currently feasible tables (ties broken by static priority). Seat it at the feasible table that is best by, in order:
   1. the construction objective: every weighted, applicable preference except `SP-04`, which means nothing on a partial plan;
   2. the most free seats;
   3. table order.

   The registry confirms every placement.
4. **Bounded repair** for a guest with no feasible table:
   - **Eviction**: remove one unlocked guest from a table that would then admit the guest, and move the evicted guest to its best legal table.
   - **Two-step chain**: the evicted guest displaces a third guest at another table, and that guest moves to a legal table.

   Each evaluated candidate costs one of `maxRepairSteps`.
5. **Squeaky wheel**: up to 4 greedy passes in total. Each pass restarts from the base state and places first the guests left unplaced in earlier passes.
6. **Backtracking fallback**: a depth-first search that starts from the locks-only state and covers all unlocked guests. It uses:
   - MRV ordering;
   - forward checking: a guest with zero options ends the branch;
   - symmetry breaking: only one empty table per `(capacity, available wheelchair seats, zone)` signature is tried.

   The search visits at most `maxRepairSteps` nodes.
7. **Failure** → `NO_SOLUTION_FOUND`, never `INFEASIBLE`: only `checkFeasibility` proofs produce `INFEASIBLE`. The state is restored to the base, and no partial plan is returned. `diagnostics` contains:

   | Field | Content |
   | :--- | :--- |
   | `unplacedGuestIds`, `totalUnplaced` | The guests that could not be seated. |
   | `unplacedGuests` | Up to 50 guests, each with per-constraint blocking counts from the registry. |
   | `repairStepsUsed`, `backtrackNodesUsed`, `maxRepairSteps` | Search effort against the budget. |
   | `searchCompleted` | `true`: the backtracking explored the whole symmetry-reduced space, so no plan exists under the valid locks; the outcome is still `NO_SOLUTION_FOUND` (`ADR-013`). `false`: the node budget cut the search short; raise `maxRepairSteps`. |
   | `suggestion` | A matching suggestion for the planner. |

### 8.4 Phase 2 — Simulated Annealing over the Feasible Space
- **State** (`state.js`, `SolverState`): per-table member lists, counts and wheelchair counts, per-family per-table counts, and raw `SP-01`..`SP-05` accumulators.
  - `evaluate(move)` returns the new total of a tentative move in `O(movers × (conflict/friend degree + family size))` without changing the assignment.
  - `apply` commits the move.
  - `verify()` recomputes all bookkeeping from scratch; the tests use it.
- **Move operators** (`moves.js`). The move kind is sampled with `moveMix`: relocate `0.45`, swap `0.40`, family-block `0.15`.
  1. **Relocate**: a random unlocked guest moves to another table. With probability `0.5` this is the table of a random family member or friend (a guided move); otherwise it is a uniformly random table.
  2. **Swap**: a random unlocked guest swaps tables with a random guest at a target table, chosen the same way. The proposal is discarded if the second guest is locked.
  3. **Family-block**: the unlocked members of a random family who sit at one table move together to another table. With probability `0.7` the target already holds other family members. If the target lacks room, the members swap with an equal number of random unlocked non-family guests from it.
  4. **3-way rotation**: a `P2` stretch operator, not implemented.
- **Two-tier legality** (`legality.js`):
  1. `fastLegality` is an index-based pre-screen. It rejects a move if it touches a locked guest, moves a guest twice, or violates `HC-01`..`HC-04` for any arriving guest, checked against the final composition of the destination table.
  2. `registryViolation` then confirms **every** pre-screen-legal move through the validator registry's `checkMove(ctx, { guestId, toTableId, tableGuestIds, availableWheelchairSeats })` before the move is applied.

  A property test checks that the two tiers agree on random moves.
- **`HC-05`–`HC-07`**: their registry `checkMove` returns `null`, so other mechanisms cover them.
  - `HC-05`/`HC-06` hold by bookkeeping. The model contains only confirmed guests, and moves only permute table membership, so each guest keeps exactly one table. `verify()` and the move tests check this.
  - `HC-07` holds because two table-level invariants always admit a valid seat numbering: count ≤ capacity, and wheelchair users ≤ available wheelchair seats. Phase 3 throws `InternalInvariantError` if either is broken.
  - The final `validatePlan` postcondition independently re-checks all seven constraints.
- **Rejected moves never change the state**: the pre-screen and `evaluate` use scratch marks that are reset afterwards. A property test fingerprints the state to check this.
- **Acceptance** (Metropolis): a move with `Δ ≥ 0` is always accepted. A move with `Δ < 0` is accepted with probability `exp(Δ/T)`, using one PRNG draw (only worsening moves draw).
- **Cooling**: geometric, `T(i) = T0 · (Tmin/T0)^(i/N)`, where `N` is the restart's iteration budget.
- **Calibration** (deterministic, per restart): `calibrationSamples` (200) moves are proposed from the start state with the restart's PRNG, and only the legal ones are kept. Then `T0 = meanWorseningΔ / −ln(initialAcceptance)` and `Tmin = T0 · finalTemperatureRatio`. If no worsening move was sampled, the mean non-zero `|Δ|` is used instead, and if there is none, `1e-3`.

  Defaults (`DEFAULT_ANNEALING`, calibrated in M4):

  | Mode | `initialAcceptance` | `finalTemperatureRatio` |
  | :--- | :--- | :--- |
  | `FULL` | `0.1` | `0.01` |
  | `INCREMENTAL` | `1e-6` | `0.001` |

  `INCREMENTAL` starts almost greedy because every move of a retained guest costs `SP-05`. With `0.05`, it never improved the baseline (measured in M4).
- **Best retention**: a restart returns its best state (an improvement greater than `1e-9`), not its final state.
- **Multi-start**: every restart begins from the same constructed state with its own seed stream.
  - The candidates are the construction result plus each restart's best state.
  - Each candidate goes through Phase 3 and is scored with the authoritative `scorePlan`. The highest total wins; ties go to the earliest candidate.
  - `result.selection` records `source`, `restartIndex` and `candidateScores`.
  - `result.restarts[]` records, per restart: seed, `T0`/`Tmin`, calibration, termination reason, start, best and authoritative scores, and move statistics (iterations, accepted, rejected, illegal by constraint, per-kind counts, registry vetoes).

### 8.5 Phase 3 — Seat Assignment (`seatAssigner.js`)
Seats are assigned per table, using the domain's `getTableSeatSlots`:
1. Locked guests keep their seats.
2. When a baseline exists and `SP-05` is weighted, wheelchair users keep a free baseline wheelchair seat.
3. Other wheelchair users take free wheelchair seats: first seats not wanted by retained guests, then the lowest number.
4. When the baseline is being preserved, other guests keep their free baseline seat at the same table.
5. Everyone else is ordered by family and then by friend links, so family members sit consecutively and linked groups sit next to each other (best-effort ring adjacency, `FR-07`). They fill free `STANDARD` seats first, then any leftover `WHEELCHAIR` seats.

`slotType` is derived from `seatNumber` (`HC-07`). If a table-level invariant is broken, Phase 3 throws `InternalInvariantError`.

### 8.6 Phase 4 — Explanations & Diff (`explainer.js`, `planDiff.js`)
- **Explanations** use the domain's `EXPLANATION_TAG` values, always in this order:
  1. `LOCKED_BY_PLANNER`
  2. `WARM_ZONE_REQUIRED`
  3. `WHEELCHAIR_SEAT_ASSIGNED` (with the seat number)
  4. `FAMILY_COHESION` (*"Seated with k of n other ⟨family⟩ members."*)
  5. `FRIEND_GROUP`
  6. `PREFERRED_ZONE_MATCH`
  7. `PRESERVED_FROM_PREVIOUS_PLAN` (same table, or same table and seat)
  8. `GENERAL_PLACEMENT`, the generic fallback: used alone, and only when none of the others applies (*"Seat meets all required seating rules; no more specific reason was identified."*)

  So every assignment has at least one tag. The fallback text must be true for every guest who gets it, including a guest whose preferred zone was missed or whose table was decided by a conflict. It therefore states only what the `validatePlan` postcondition guarantees, and names no reason (`ADR-014`).
- **Summary** (`ADR-015`): every assignment of a `SUCCEEDED` result also has `explanationSummary`, the same reasons as one sentence (`AC-14`). Example: *"Requires warm seating; placed at WARM table Table 05; seated with 2 of 3 other Dhillon Family members."*
  - Each reason is written once, as a clause. A tag's `message` is its clause as a sentence. The summary is all clauses of the guest, in tag order, joined with `; `.
  - With a single tag, the summary equals its message. This includes the `GENERAL_PLACEMENT` fallback.
  - So the summary is never empty, says neither more nor less than the tags, and is as deterministic as they are.
  - There is no length limit. On the sample wedding the median and maximum are 53 and 193 characters in `FULL` mode, and 107 and 247 in `INCREMENTAL` mode, where most guests also have `PRESERVED_FROM_PREVIOUS_PLAN`.

  Tags and summaries are built after the winning candidate has been selected, so they cannot affect feasibility, assignments or scores.
- **Stored plans** *(M5)*: `explainAssignments({ snapshot, assignments, baselineAssignments? })` gives the explanations for any valid plan, with the same code. The backend uses it after a manual adjustment. A test shows that it returns exactly what the optimizer returned for the same plan.
- **`PlanDiff`** (`computePlanDiff`, exported) has two parts:
  - `summary`, stored as `SeatingPlan.diffSummary`: counts for `added`, `removed`, `moved`, `reseated` and `unchanged`, plus `unlockedDueToInvalidity` (guest IDs) and `churnRate = moved / |guests in both plans|` (0 when no guest is in both).
  - `details`: the `added`, `removed` and `unchanged` guest IDs, plus `moved[] { guestId, fromTableId, toTableId, fromSeatNumber, toSeatNumber }` and `reseated[] { guestId, tableId, fromSeatNumber, toSeatNumber }`.

  When a guest has several assignments, the first in canonical order is used.

### 8.7 Scoring
- `scorePlan` (requirements §3) remains the authority. Candidate selection, `initialScore`, `scoreBreakdown` and the postcondition all use it.
- Incremental scoring lives in `state.js` (decision in §2.1). Each component has an accumulator:
  - `SP-01`: pairs per family, against `familyIdealPairs`;
  - `SP-02`: matched friend priorities;
  - `SP-03`: matched zone preferences;
  - `SP-04`: the sum of utilization terms over used tables (`τ = 0.6`);
  - `SP-05`: the count of guests retained at their baseline table.

  The accumulators are combined with the same applicability rules and normalization as `combineScores`, and they respect the mode and weights.
- During search, `SP-05` uses the table-level proxy `sameTable / |R|`, because seats are chosen only in Phase 3. The proxy equals the validator's value when Phase 3 keeps every retained guest's baseline seat. With wheelchair-seat contention, the real value lies in `[0.85 × proxy, proxy]`.
- **Verified**:
  - After random sequences of every move kind, the accumulated `FULL` score equals `scorePlan` to within `1e-9`, including on the 400-guest sample.
  - The `INCREMENTAL` score equals a table-level oracle.
  - The real-seat `SP-05` stays within the bound above.

### 8.8 Performance at ~400 Guests / 48 Tables (measured in M4, local)
- **Environment**: Node `v24.16.0`, Windows 11, Intel i5-1340P, default budgets. Sample wedding: 440 guests (400 confirmed), 48 tables, 69 families, 141 relationships. Times on Lambda are in §10.5.
- **`FULL`**, 10 seeds:
  - solver compute: median `290.1 ms`, p95 `321.9 ms`;
  - iterations: 424 461–450 000;
  - score: `56.53` after construction → median `73.53` (range `73.07`–`74.20`);
  - zero violations.

  Phase times for seed `20261218`:

  | Feasibility | Construction | Annealing | Seats | Scoring | Validation |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | `2.6 ms` | `21.7 ms` | `285.0 ms` | `2.7 ms` | `3.7 ms` | `2.0 ms` |
- **`INCREMENTAL`** (`AC-06` scenario), 10 seeds: median `29.7 ms`, p95 `40.0 ms`; at least `99.49%` of unaffected guests kept; score gain `+0.02` to `+0.41`.
- **Repeated in M5** (same laptop, `npm run bench:optimizer`): iterations, scores and kept guests are identical for every seed. Times were higher: `FULL` median `382.1 ms`, p95 `404.6 ms`; `INCREMENTAL` median `32.7 ms`, p95 `73.0 ms`. The committed M4 code, run in turn with the M5 code on the same evening, was slower too (medians of three runs `349.7`–`392.9 ms`, against `392.3`–`429.5 ms` for M5).
- **Memory**: peak process RSS `131.2 MiB` (the whole Node.js process); heap used at most `53.5 MiB`.
- **Known weak cases**:
  1. Greedy traps depend on the bounded backtracking. If `maxRepairSteps` is too small, the result is `NO_SOLUTION_FOUND` with `searchCompleted: false`.
  2. Backtracking is exponential in the worst case. Large hard instances (dense conflicts with tight warm or wheelchair capacity) can use up the budget without a proof.
  3. Large families with tight tables may plateau.
  4. A `SAFETY_TIMEOUT` breaks determinism. This is reported, not hidden.
  5. In the M4 calibration runs, `INCREMENTAL` moved about 12% of unaffected guests to gain score when the baseline was weak (construction-only). Raise the `SP-05` weight to keep more guests in place. From optimized baselines (the `AC-06` setting) it kept at least `99.49%`.

### 8.9 Public API & Result Contract (`index.js`)
- `optimizeSeating({ snapshot, mode = 'FULL', baselineAssignments?, baselinePlan?, options? })`.
- `reoptimizeSeating({ snapshot, baselineAssignments, baselinePlan?, mode = 'INCREMENTAL', options? })` throws `InputValidationError` without `baselineAssignments`. `INCREMENTAL` mode always requires a baseline.
- `options`:
  - `seed`, `weights`;
  - `budget { restarts, iterationsPerRestart, incrementalIterations, plateauIterations, maxRepairSteps }`;
  - `preserveLocked` (default `true`);
  - `safetyTimeoutMs`, `now`, `planId`, `timestamp`;
  - `annealing { initialAcceptance, finalTemperatureRatio, calibrationSamples, moveMix }`.
- Also exported: `OPTIMIZER_OUTCOME`, `MAX_DIAGNOSTIC_GUESTS`, `DEFAULT_ANNEALING`, `DEFAULT_SEED`, `OPTIMIZER_VERSION`, `resolveOptimizerOptions`, `Mulberry32`, `createPrng`, `deriveRestartSeed`, `RESTART_SEED_STEP`, `computePlanDiff`, `explainAssignments` (M5).
- **Fields in every result**:
  - `outcome`, `mode`, `optimizerVersion`;
  - `feasibility`: the `checkFeasibility` report;
  - `warnings`: feasibility warnings, plus `LOCKED_ASSIGNMENT_UNLOCKED`, `BASELINE_NEWER_THAN_SNAPSHOT` and `SAFETY_TIMEOUT`;
  - `solverRun { seed, budget, iterations, terminationReason, computeMs, deterministic }`;
  - `stats.timings`: wall-clock time per phase.
- **Fields per outcome**:

  | Outcome | Fields |
  | :--- | :--- |
  | `INVALID_INPUT` | `inputErrors` |
  | `INFEASIBLE` | `blockers` |
  | `NO_SOLUTION_FOUND` | `diagnostics`, `construction` |
  | `SUCCEEDED` | `assignments` (`ExplainedSeatAssignment[]` in canonical guest order: each has at least one explanation and a non-empty `explanationSummary`, §8.6), `scoreBreakdown`, `initialScore`, `validation`, `restarts`, `selection`, `construction`, `retention` (`INCREMENTAL`), `diff` (with a baseline), `baseline` (staleness, with `baselinePlan`), `planFields` |

  `planFields` holds the `SeatingPlan` fields that M5 persists: `sourceMode`, `parentPlanId`, `inputDataVersion`, `inputCounts`, `expectedAssignmentCount`, `optimizerVersion`, `solverRun`, `scoreBreakdown`, `validationSummary` and `diffSummary`.

---

## 9. RSVP Re-Optimization (`reoptimizer.js`)

### Mode A — `INCREMENTAL` (default)
1. **Baseline**: `baselineAssignments` (required) and the current snapshot. An optional `baselinePlan { id, inputDataVersion }` adds `result.baseline { planId, inputDataVersion, currentDataVersion, stale }` (via the domain's `isPlanStale`). If the baseline claims a newer `dataVersion` than the snapshot, a `BASELINE_NEWER_THAN_SNAPSHOT` warning is added. The backend chooses `baselinePlanId`: by default `event.activePlanId`; a named plan must be `ACTIVE`, `DRAFT` or `ARCHIVED`.
2. **Feasibility**: `F1`–`F8` run with valid locks pre-placed. An RSVP surge above capacity returns `INFEASIBLE` and does not change the baseline.
3. **Lock audit** (`auditLockedAssignments`): invalid locks are unlocked, with a `LOCKED_ASSIGNMENT_UNLOCKED` warning that gives the reason, and listed in `PlanDiff.unlockedDueToInvalidity`. Valid locks are pinned (`preserveLocked`, default true).
4. **Prune and audit** (`retainBaseline`): baseline entries are processed in canonical order, using the first entry per guest.
   - Guests who are now `PENDING`/`DECLINED`, or who were deleted, are pruned (`HC-06`).
   - A still-confirmed guest is re-queued if its entry is no longer valid. The recorded reason is one of `LOCK_INVALIDATED`, `UNKNOWN_TABLE`, `INVALID_SEAT_NUMBER`, `DUPLICATE_SEAT_SLOT`, `HC-03` (a wheelchair user no longer in a wheelchair seat), or the ID of the constraint the registry reports (`HC-01`..`HC-04`).
   - Every other guest is retained at their baseline table.
5. **Place** re-queued and newly confirmed guests with Phase 1:
   1. direct placement;
   2. eviction or chain repair, which may relocate retained unlocked guests;
   3. squeaky-wheel passes;
   4. the backtracking fallback, which restarts from the locks only and may therefore move retained guests.
6. **Anneal**: one restart of `incrementalIterations` with `INCREMENTAL` weights (`SP-05` = 30) and the near-greedy calibration (§8.4). Phase 3 keeps baseline seats where possible.
7. **Classify**: `INVALID_INPUT`, proven `INFEASIBLE`, `NO_SOLUTION_FOUND` or `SUCCEEDED`, exactly as in `FULL` mode.
8. **Report**: `diff` against the baseline, and `retention { retained, lockedPinned, requeued[{ guestId, reason }], pruned, newlyPlaced }`.

### Mode B — `FULL`
Runs the full pipeline from scratch, honouring valid locks when `preserveLocked = true`, and still computes the `PlanDiff` against the baseline for visibility. With the default `FULL` weights (`SP-05` = 0), the baseline does not affect the score.

---

## 10. Key Data Flows

### 10.1 Optimization Job (Step Functions)

```mermaid
sequenceDiagram
    actor Planner
    participant Web as React app
    participant API as ApiFunction
    participant SFN as Step Functions
    participant L1 as LoadAndCheckFeasibility
    participant L2 as OptimizeAndStagePlan
    participant L3 as VerifyStagedPlan
    participant L4 as FinalizeJob
    participant DDB as DynamoDB

    Planner->>Web: Optimize / Re-optimize
    Web->>API: POST /optimize or /reoptimize
    API->>DDB: PutItem job (QUEUED, options)
    API->>SFN: StartExecution(name=jobId, input={jobId,eventId})
    API-->>Web: 202 {job}
    loop every 1.5 s until terminal
        Web->>API: GET /jobs/{jobId}
        API->>DDB: GetItem (strongly consistent)
    end
    SFN->>L1: {jobId,eventId}
    L1->>DDB: job→VALIDATING; read dataVersion; load snapshot; IV + F1–F8; store report and its dataVersion on job
    L1-->>SFN: {check, inputDataVersion}
    alt check = FEASIBLE
        SFN->>L2: {jobId,eventId,inputDataVersion}
        L2->>DDB: job→RUNNING; reload snapshot (+baseline); solve; postcondition validatePlan
        L2->>DDB: Put plan STAGING; BatchWrite assignments (25/chunk)
        L2-->>SFN: {solve:'STAGED', planId, assignmentCount}
        SFN->>L3: {jobId,eventId,planId}
        L3->>DDB: job→VERIFYING; consistent Query count; reload snapshot; validatePlan; plan→DRAFT (or ABANDONED)
        L3-->>SFN: {verify:'VERIFIED'|'INPUT_CHANGED'|'INVALID'}
    end
    SFN->>L4: {jobId, eventId, outcome fields}
    L4->>DDB: Transaction: job terminal status (+ optional activation + history)
```

### 10.2 Batch RSVP + Incremental Re-Optimization
1. `POST /guests/rsvp` with a family's 4 guests → one transaction (4 guest updates + `dataVersion` bump + history) → active plan becomes stale.
2. Dashboard shows "Plan out of date — 4 newly confirmed guests unseated" (from `/validate`).
3. `POST /reoptimize { mode: 'INCREMENTAL' }` → job → `DRAFT` plan with `diffSummary`.
4. Planner reviews the diff summary and activates (`POST /plans/{planId}/activate`), or the job was started with `activateOnSuccess`.

If an activation with `activateOnSuccess` is refused (for example because the data changed again), the job is still `SUCCEEDED`: the plan stays a `DRAFT`, and `job.diagnostics.activation` has the reason.

### 10.3 Manual Adjustment (`P1`)
Client preview via `validateAdjustment` → `POST /adjustments { ..., planVersion }` → the service loads snapshot, plan and baseline (strong), applies the change, runs `validatePlan`, rebuilds the explanations of everybody at the affected tables and the figures of the plan (score, validation, difference) → one transaction (§5.4) → `200 { planId, planVersion, scoreBreakdown, diffSummary, validationSummary, affectedTableIds, updatedAssignments }`.

- A `MOVE` or `SWAP` must lead to a plan **without any violation**. Otherwise `422`; each violation says with `introduced` whether this change caused it.
- A `TOGGLE_LOCK` moves nobody, so it is also possible in a plan that the latest RSVP changes made invalid. Planners lock seats before re-optimizing.
- `409`: outdated `planVersion`, `SEAT_LOCKED` (guest or target seat), `PLAN_NOT_ADJUSTABLE` (only `DRAFT` and `ACTIVE` plans can be adjusted).
- A change that changes nothing answers `200` without a write.

### 10.4 Backend Performance with 400 Guests (measured in M5, local)

`npm run measure:backend` plays the planner's workflow on the sample wedding, 20 rounds after 3 warm-up rounds, and checks every result. Environment: Node `v24.16.0`, Windows 11, Intel i5-1340P, nothing else running. Everything runs in one process with the table **in memory**, so the times are the computing time of the backend. They contain **no network, DynamoDB, Lambda or Step Functions**; those are in §10.5. The numbers of table requests do not depend on the computer.

| Operation | Median | p95 | Reads | Writes |
| :--- | ---: | ---: | ---: | ---: |
| Create an event | `0.26 ms` | `0.38 ms` | 0 | 1 |
| Import the sample wedding (698 records) | `19.78 ms` | `35.83 ms` | 7 | 31 |
| Load the snapshot | `3.03 ms` | `7.08 ms` | 6 | 0 |
| List 440 guests (181 KB) | `3.26 ms` | `6.86 ms` | 2 | 0 |
| Create / update / delete a guest | `0.45` / `0.12` / `0.66 ms` | `0.72` / `0.23` / `1.12 ms` | 2 / 2 / 4 | 1 |
| Create / update / delete a table | `0.17` / `0.10` / `0.06 ms` | `0.33` / `0.21` / `0.17 ms` | 2 | 1 |
| Feasibility report | `4.16 ms` | `8.75 ms` | 7 | 0 |
| **`FULL` job**, request to stored result | `409.01 ms` | `502.16 ms` | 28 | 25 |
| — of which solver | `387.28 ms` | `475.63 ms` | | |
| — of which storing the plan and 400 seats | `2.84 ms` | `6.17 ms` | | |
| Read a plan with 400 seats (202 KB) | `3.98 ms` | `6.04 ms` | 3 | 0 |
| Validate a plan | `7.06 ms` | `11.36 ms` | 9 | 0 |
| Activate a plan | `8.24 ms` | `15.91 ms` | 10–11 | 1 |
| RSVP batch, 9 guests | `2.52 ms` | `4.09 ms` | 11 | 1 |
| **`INCREMENTAL` job** | `60.54 ms` | `81.26 ms` | 34 | 25 |
| — of which solver | `31.60 ms` | `48.96 ms` | | |
| RSVP batch → job → activated plan | `79.62 ms` | `106.49 ms` | | |
| Difference of two plans | `5.54 ms` | `8.27 ms` | 5 | 0 |
| Swap two guests by hand | `16.07 ms` | `25.04 ms` | 10 | 1 |
| Lock a seat | `16.56 ms` | `25.99 ms` | 10 | 1 |
| Delete the event (more than 1 500 records) | `3.05 ms` | `8.99 ms` | 6 | 63 |

All plans were complete and without a violation (`FULL` score median `73.54`); at least `98.99%` of the unaffected guests kept their table. The process used at most `219 MiB`.

Repeated on 2026-12-19 with the code after the release audit: `291.05 ms` for a `FULL` job, `49.26 ms` for an `INCREMENTAL` job and `63.19 ms` from the RSVP batch to the activated plan (medians), at most `213 MiB`. The numbers of reads and writes are the same.

**On AWS**: the batches of an import or of a staged plan are written one after the other, so their 29 and 16 requests add up with DynamoDB's latency. A query of 440 guests fits one page of 1 MB.

### 10.5 Performance on AWS with 400 Guests (measured in M6)

`npm run smoke:aws -- --rounds=10` on 2026-12-19, region `ap-south-1`, Lambda sizes as in §11.1. Each round creates an event, imports the sample wedding, runs a `FULL` job with activation, changes 9 RSVPs and runs an `INCREMENTAL` job with activation. All plans were complete and without a violation. These are measurements of the deployed services; do not mix them with the local ones in §8.8 and §10.4.

| Job | Count | Request to stored result: median / p95 / max | Execution in Step Functions | Solver |
| :--- | ---: | ---: | ---: | ---: |
| `FULL` | 11 | `1217` / `1407` / `1407 ms` | `1406` / `1664` / `1664 ms` | `501` / `557` / `557 ms` |
| `INCREMENTAL` | 12 | `824` / `1077` / `1077 ms` | `1057` / `1363` / `1363 ms` | `65` / `94` / `94 ms` |
| `FULL`, four jobs at once | 4 | `1881` / `3308` / `3308 ms` | `1860` / `3337` / `3337 ms` | `519` / `746` / `746 ms` |

- An execution ends a little after the job: the result is stored before the last task returns. With so few jobs, p95 is the slowest one.
- **After a pause** (first run after the deployment, every function starting cold): one `FULL` execution took `2238 ms` with `642 ms` in the solver.
- **States**, median: `LoadAndCheckFeasibility` `194 ms`, `OptimizeAndStagePlan` `407 ms` (both modes together), `VerifyStagedPlan` `148 ms`, `FinalizeJob` `277 ms`. Every job has 6 state transitions and at most `247` bytes between two states.
- **Lambda**: cold starts add `197`–`339 ms`. At most `204 MB` of memory are used, so the sizes are chosen for computing power, not for memory. The API function needs `21 ms` per request (median of 298).
- **API**, as seen from the development computer, so with the way over the internet: median `68`–`425 ms` by route, for example the sample import `425 ms` and the active plan with 400 seats `223 ms` (p95 `505 ms`). The slowest request of both runs took `1017 ms` (cold start); the target is p95 below `3 s`.

Compared with §10.4, a job spends most of its time on the way between the services: for `FULL`, the solver is less than half of it.

---

## 11. AWS Infrastructure Architecture (`infra/`)

**Status (M6, 2026-12-19)**: everything in this section is implemented in `infra/` and deployed. The backend is verified in §13.5. Amplify Hosting followed in M7 and is verified too (§11.7). Region `ap-south-1`, stack `shaadi-seating-solver-dev`, stage `dev`.

### 11.1 Compute and Services

All names begin with `shaadi-seating-dev`. Tags: `Project: ShaadiSeatingSolver`, `Environment: development`, `ManagedBy: SAM`.

| Resource | Configuration | Notes |
| :--- | :--- | :--- |
| **Lambda runtime** | `nodejs24.x`, `arm64`, ESM, bundled by `infra/scripts/build-lambda.js` with esbuild (`ADR-019`); SAM only packages the bundles (`SkipBuild`) | `nodejs24.x` verified as supported (deprecation listed as 2028-04-30). `nodejs26.x` is also available; staying on 24.x per project decision — revisit after the hackathon. |
| `ApiFunction` | 512 MB, timeout **20 s** | Single HTTP router, bundle `api`. Kept well under the 30 s HTTP API integration limit. |
| `LoadAndCheckFeasibilityFunction` | 512 MB, 30 s | The five workflow functions share the bundle `workflow`, each with its own handler, memory, time limit and role. |
| `OptimizeAndStagePlanFunction` | **1 769 MB** (= 1 vCPU), timeout **120 s** | Solver is single-threaded, so more than 1 vCPU gives no benefit; 1 769 MB is the documented one-vCPU point. Covers 60 s safety timeout + staging writes. Adjust after benchmarking. |
| `VerifyStagedPlanFunction` | 1 024 MB, 60 s | |
| `FinalizeJobFunction` | 512 MB, 30 s | *(M6: was 256 MB, 15 s)* With `activateOnSuccess` it validates the complete plan again. |
| `MarkJobFailedFunction` | 256 MB, 30 s | *(M6: was 15 s)* Nothing else would end the job, so it gets more time. |
| `CleanupEventFunction` (`P1`) | 512 MB, 300 s, async invoke | Bundle `cleanup`. Lambda repeats a failed run twice. |
| **API Gateway** | HTTP API, stage `$default`, Cognito JWT authorizer on every route except `GET /api/v1/health`; CORS for `http://localhost:5173` and the address in the parameter `WebAppOrigin` (`https://main.d2q3x1flukypfm.amplifyapp.com` since M7); at most 25 requests per second, burst 50 | One route per method (`/api/v1/{proxy+}`); the 46 routes are known only to the router (`ADR-021`). Differences to the local backend: API Gateway itself answers `401` as `{"message":"Unauthorized"}`, and a method that no route knows with `404`. |
| **Step Functions** | `OptimizationWorkflow`, **Standard** type | Execution name = `jobId` (duplicate starts fail with `ExecutionAlreadyExists` instead of running twice). |
| **DynamoDB** | §5; deletion protection, PITR, `DeletionPolicy` and `UpdateReplacePolicy` `Retain` | No deployment can delete or replace the data. |
| **Cognito** | User Pool (tier Lite) + public app client (no secret), email sign-in, passwords of at least 12 characters, access token 60 min; `Retain` and deletion protection | Sign-up by visitors is off (`AllowSelfSignUp`). The web app uses SRP. `ADMIN_USER_PASSWORD_AUTH` needs AWS credentials and serves the deployed smoke test. |
| **Amplify Hosting** | App `shaadi-seating-dev-web`, branch `main`, files uploaded by `npm run web:deploy` | No Git connection, build or role (§11.7). Online at `https://main.d2q3x1flukypfm.amplifyapp.com`. |
| **CloudWatch Logs** | 30-day retention, structured JSON | Four groups: API function, all workflow tasks together, cleanup, API access log (no names or tokens). |

### 11.2 Verified AWS Service Limits & Design Margins

Verified against official AWS documentation on 2026-12-17/18 (see the Task 2 entry in [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md)).

| Limit (official) | Value | Our design |
| :--- | :--- | :--- |
| Lambda max timeout | 1 800 s (standard functions) | ≤ 120 s |
| Lambda memory | 128–10 240 MB; 1 769 MB ≈ 1 vCPU | 256–1 769 MB |
| Lambda sync payload | 6 MB request / 6 MB response | API responses < 1 MB (400-guest plan ≈ 0.2–0.4 MB est.) |
| Lambda package | 50 MB zipped (direct upload), 250 MB unzipped | esbuild bundles, expected < 5 MB |
| Step Functions state input/output | 256 KiB | < 8 KB per state (IDs + outcome codes only; `AC-11`) |
| DynamoDB `TransactWriteItems` | 100 actions, 4 MB, no duplicate item | ≤ 99 actions (§5.4), checked in the code |
| DynamoDB `BatchWriteItem` | 25 requests, 16 MB, not atomic, no conditions | 25-item chunks + retries (§5.6) |
| DynamoDB item size | 400 KB | Job reports capped at 64 KB; history details at 32 KB |
| DynamoDB GSI reads | Eventually consistent only | GSI used only for event listing |
| HTTP API integration timeout | 30 s | Lambda timeout 20 s; p95 target < 3 s |
| HTTP API payload | 10 MB | Import body ≤ 1 MB |

### 11.3 Step Functions Workflow Design

- **State contracts** (everything else is in DynamoDB):
  - Execution input: `{ "jobId", "eventId" }` (mode and options are read from the job item).
  - `LoadAndCheckFeasibility` → `{ "check": "FEASIBLE"|"INFEASIBLE"|"INVALID_INPUT", "inputDataVersion" }`
  - `OptimizeAndStagePlan` → `{ "solve": "STAGED"|"NO_SOLUTION_FOUND"|"INFEASIBLE"|"INVALID_INPUT", "planId"?, "assignmentCount"? }`
  - `VerifyStagedPlan` → `{ "verify": "VERIFIED"|"INPUT_CHANGED"|"INVALID" }` — `VERIFIED`: complete and valid against current data (plan `DRAFT`, flagged stale if `dataVersion` moved on); `INPUT_CHANGED`: data changed during the run and the plan is no longer valid; `INVALID`: incomplete or invalid although data did not change (an optimizer/persistence bug). The latter two set the plan `ABANDONED`.
  - Each task's result (`$states.result.Payload`) is merged into the state with a JSONata `Output` (`ADR-020`), so only these fields are carried forward.
- **Retries**: every Lambda task retries `Lambda.ServiceException`, `Lambda.AWSLambdaException`, `Lambda.SdkClientException`, `Lambda.TooManyRequestsException` (interval 2 s, backoff 2.0, at most 3 repetitions, jitter). `OptimizeAndStagePlan` also repeats a `PartialWriteError` after 2 s and 4 s: it means that not all seats of a plan could be written, and repeating the task completes them. `MarkJobFailed` repeats after every error, up to 4 times. Handlers are **idempotent**: deterministic `planId`, conditional status transitions that accept "already in target state", deterministic assignment keys.
- **Time limits**: every task state waits 15 s longer than its function may run. The execution as a whole has no limit, because such a limit would end it without `MarkJobFailed`. Lambda reports its own time limit as `Sandbox.Timedout`; the workflow passes it on as `States.Timeout`.
- **Failure handling**: `Catch States.ALL` on every other task → `MarkJobFailed` (records `errorCode` `WORKFLOW_TASK_FAILED`, or `WORKFLOW_TIMEOUT` for `States.Timeout`; sets any `STAGING` plan to `ABANDONED`) → `Fail` state. Only the name of an error enters the state, never its message, which could quote guest data. `FinalizeJob` maps business outcomes: `INVALID_INPUT`, `INFEASIBLE`, `NO_SOLUTION_FOUND`, `SUCCEEDED`, or `FAILED` with `errorCode` `INPUT_CHANGED_DURING_RUN` / `VERIFICATION_FAILED`.
- **Status in M6**: the definition is `infra/statemachine/optimization-workflow.asl.json`. `infra/test/workflow.test.js` runs it with an interpreter and compares every call, retry and result with `backend/src/local/localWorkflow.js`. On 2026-12-19 the definition also ran in Step Functions: 36 executions succeeded, and one broke off through `MarkJobFailed` as intended, because its event was deleted during the job. `executionArn` stays `null`, because it follows from the job ID: the execution has the same name.
- **Known gap**: if somebody stops an execution by hand, no state runs any more and the job stays unfinished.
- **Start failures**: if `StartExecution` fails after the job item was written, the API marks the job `FAILED` (`WORKFLOW_START_FAILED`) and returns `500`.
- **Why Step Functions is meaningful here**: it orchestrates validation → branching on feasibility → compute → verification → finalization, isolates the heavy compute from the 30 s API path, provides per-step retries, and gives an auditable execution history per job (useful in the demo video).

### 11.4 IAM (least privilege)

DynamoDB transactions are authorized on their **underlying item actions** (verified): `PutItem`, `UpdateItem`, `DeleteItem`, and `ConditionCheckItem` for `ConditionCheck` actions; no separate "transact" permission is relied on. IAM has no action `dynamodb:TransactWriteItems`; a policy that names it is invalid.

| Principal | Permissions |
| :--- | :--- |
| `ApiFunction` | `dynamodb:GetItem, Query, PutItem, UpdateItem, DeleteItem, ConditionCheckItem, BatchWriteItem` on the table; `dynamodb:Query` on `GSI1`; `states:StartExecution` on `OptimizationWorkflow`; `lambda:InvokeFunction` on `CleanupEventFunction` (`P1`). |
| Workflow task functions | `GetItem, Query, PutItem, UpdateItem, ConditionCheckItem` (+ `BatchWriteItem` for `OptimizeAndStagePlan` and `MarkJobFailed`) on the table only. |
| `CleanupEventFunction` | `GetItem, Query, BatchWriteItem` on the table. |
| State machine role | `lambda:InvokeFunction` on the five workflow functions only. Only state machines of this project in this account can use the role. Execution logging is off: the execution history (90 days) already has every step. |

In `template.yaml` these are five roles: `ApiFunctionRole`, `WorkflowTaskRole`, `PlanWriterRole` (the two tasks with `BatchWriteItem`), `CleanupFunctionRole` and `OptimizationWorkflowRole`. Each function role may also write into its own log group. No role has a wildcard in an action or, except for the streams of its log group, in a resource.

**Deployment identity** (`ADR-022`, `infra/bootstrap/deployer.yaml`, stack `shaadi-seating-dev-identity`). The account owner creates it once ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity)). The IAM user `shaadi-seating-dev-deployer` has no access key and signs in with `aws login`.

| Policy | Allows |
| :--- | :--- |
| `SignInLocalDevelopmentAccess` (AWS managed) | Temporary credentials through `aws login`. |
| `…-deploy-stack` | The stacks `shaadi-seating-solver-dev` and `aws-sam-cli-managed-default` (without deleting them). The bucket of the SAM CLI, and in it only the objects under `shaadi-seating-solver-dev/`. The roles `shaadi-seating-solver-dev-*`: creating, changing and deleting them only with the boundary, with inline policies only, and passing them only to Lambda and Step Functions. |
| `…-deploy-services` | Creating and changing the functions, state machine, log groups and table of this project by name, and its HTTP API and user pool by tag (below). Deleting the table or a user pool is denied. |
| `…-test` | Creating, using and deleting tables `shaadi-contract-test-*`; reading the application table and executions; creating and deleting test users in the user pool with the project tag. |
| `…-hosting` (M7) | Reading the Amplify app of this stack and uploading to its branch `main`; reading the outputs of this stack. No creating, changing or deleting of apps, branches or domains. |

**Permissions boundary** `shaadi-seating-dev-boundary`: the most that any role of the application can do. The deployer may write roles, so without this limit it could give itself more permissions through one of them. It cannot change the boundary, its own policies or other users.

**HTTP API and user pool.** Both get a random ID, so their policies cannot name them. `template.yaml` gives them the tag `Project=ShaadiSeatingSolver`, and the deployer is limited like this:

| Operation | Condition |
| :--- | :--- |
| Change or delete an API or its stages; change a user pool or its clients; manage test users | The resource has the tag (`aws:ResourceTag/Project`) |
| Create a user pool or a stage | Only through CloudFormation (`aws:CalledViaFirst`), and with the tag in the request (`aws:RequestTag/Project`) |
| Create an API; tag an API, a new stage or a user pool | Only through CloudFormation |
| Read HTTP APIs | All in the region: after a deletion there is no tag to look at |

Without the second and third row, the deployer could put the tag on a resource of another project with a direct call and then change it. AWS documents only for REST APIs that child resources inherit tags, so creating a stage does not rely on that. Two stages of this project in one account would share the tag; a second stage needs a tag of its own.

**`apigateway:TagResource`**: API Gateway asks for this action when a stage is created with tags (found by the first deployment). The Service Authorization Reference does not list it, and IAM Access Analyzer and `cfn-lint` (`W3037`) call it unknown. `validate-policies.js` names this one finding as known; every other finding still fails the check.

**Actions on all resources** (`*`):

| Action | Why |
| :--- | :--- |
| `logs:…LogDelivery` (5 actions), `PutResourcePolicy`, `DescribeResourcePolicies`, `DescribeLogGroups`, `DescribeIndexPolicies` | Needed to create log groups and for the access log of the HTTP API. AWS offers no resource level for them. `PutResourcePolicy` is the only one that could affect other log groups. |
| `cognito-idp:CreateUserPool` | A new pool has no ID yet. Limited by the conditions above. |
| `cloudformation:ValidateTemplate`, `GetTemplateSummary`, `states:ValidateStateMachineDefinition`, `access-analyzer:ValidatePolicy` | They check a text and change nothing. |
| `dynamodb:ListTables` | Finds test tables that were left over. It shows names only. |

**Checks**
- `infra/test/permissions.test.js` decides 62 requests of the deployer like IAM does: what a deployment needs is allowed, and resources of other projects, roles without the boundary and deleting data are refused. `infra/test/application.test.js` runs the 400-guest workflow with exactly the DynamoDB permissions of each role.
- `infra/test/template.test.js` checks that the roles stay inside the boundary and that the deployer has no way to more permissions.
- `npm run aws:validate-policies` sends every policy to IAM Access Analyzer. No error and no security warning (2026-12-19), apart from the known finding above.
- Whether the permissions are **sufficient** shows only the deployment. They are, since `apigateway:TagResource` was added: the stack was created completely on 2026-12-19, the API was changed, and both tests in AWS ran with this identity. Changing other resources later may still need something that has not been tried.

### 11.5 AWS Console vs. AWS CLI / SAM CLI Responsibilities

| Task | Where | Notes |
| :--- | :--- | :--- |
| Account setup, billing alarm / AWS Budget, enable region | **Console** | One-time, by the account owner. |
| Deployment identity | **AWS CLI** (stack `shaadi-seating-dev-identity`), **Console** (password, MFA), then `aws login` | Once, by the account owner ([PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity)). No access keys, and never the root user for deployments. |
| Validate, build and deploy backend stack (DynamoDB, Cognito, HTTP API, Lambdas, state machine, log groups, IAM) | **npm scripts** around the SAM CLI: `aws:validate`, `aws:build`, `aws:deploy` | Infrastructure is never created by hand in the console. The scripts refuse the root user and other regions. |
| Local handler testing | `npm test`, `npm run smoke:backend` | `sam local` needs Docker, which this project does not use. |
| Run/inspect a workflow execution | **AWS CLI** `aws stepfunctions start-execution` / `describe-execution`; **Console** for the visual execution graph | Console graph is useful for the demo video. |
| Logs | `sam logs --tail` or **Console** (CloudWatch) | |
| Demo planner and demo wedding | `npm run demo:seed` | Other users: `aws cognito-idp admin-create-user`. |
| Amplify app and branch | **Account owner**, with the identity stack | §11.7 |
| Build and upload the web app | `npm run web:deploy` | With the deployment identity. |
| Teardown | **Account owner**: `sam delete` in `infra/`; the Amplify app goes with the identity stack | The table and the user pool stay. Delete them by hand, after switching off their deletion protection, only if their data is not needed any more. |

### 11.6 Resources and Cost

Every service is paid by use; there is no EC2, NAT gateway, VPC or provisioned concurrency. **The stack is not free.** Idle, it still costs the storage of data, backups and logs.

| Resource (logical name) | Purpose | What costs money | Data |
| :--- | :--- | :--- | :--- |
| `DataTable` | All weddings (§5) | Requests, storage, backups (PITR) | **Persistent** |
| `UserPool` | Accounts | Monthly active users beyond the free allowance | **Persistent** |
| `HttpApi` | Public API | Requests | — |
| 7 functions | API, workflow, cleanup | Requests and computing time by memory | — |
| `OptimizationWorkflow` | Jobs | State transitions: 6 states for a job that succeeds | History, 90 days |
| 4 log groups | Logs | Written and stored volume | 30 days |
| `WebApp` in the identity stack | Hosting of the web app | Stored files and data sent to browsers; no build minutes | The uploaded files |
| Bucket `aws-sam-cli-managed-default-*` | Uploads of the SAM CLI | Storage | Old bundles; may be emptied |
| Table `shaadi-contract-test-*` | Only during `npm run test:dynamodb-aws` | Requests | Temporary, deleted by the script |

**Bounds**: the request limit of the API, the time limits of the functions, and the concurrency limit of the account (10 for the new account, read on 2026-12-18). The functions reserve no concurrency, because this would take it from the others; the workflow repeats calls that were throttled. An AWS Budget with an alarm is recommended and is set up by the account owner.

### 11.7 Amplify Hosting (`ADR-023`)

**Status (2026-12-19): online at `https://main.d2q3x1flukypfm.amplifyapp.com`.** The account owner created the app with the identity stack, and the deployment identity uploads the files. `npm run web:deploy` and the browser test (§13.6) pass on this site.

| Part | Where |
| :--- | :--- |
| App `shaadi-seating-dev-web`, branch `main`, rewrite rule, security headers | `infra/bootstrap/deployer.yaml`, because creating an app cannot be limited to one app. So the deployer does not need that permission. |
| Address | `https://main.<app-id>.amplifyapp.com`, output `WebAppUrl`. HTTPS comes from Amplify. |
| Single-page app | One rewrite rule: source `</^[^.]+$/>`, target `/index.html`, status `200`. Every address without a dot gets the page of the app, so opening or reloading `/events/…` works. A missing file gets `404`. |
| Headers | `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` |
| Upload | `infra/scripts/deploy-web.js`: builds with the outputs of the application stack, sends each file to the address that Amplify gives for it, starts the deployment and waits for its end. Then it checks the page, a path inside the app, the headers, and whether the API accepts the site. |

**Why not the status `404-200`?** The first version of the rule used it, with the source `/<*>`. Amplify then answered `/events/…/seating` with a redirect to the same address with a slash at the end, and after that with the right page, but the status `404`. The present rule is the one of the AWS CDK library for single-page apps. The account owner applied it on 2026-12-19, as an update of the existing app. On the hosted site, nine addresses answer `200` without a redirect, when opened and when reloaded.

---

## 12. Security Architecture

- **Authentication**: Cognito JWT verified by the HTTP API authorizer before Lambda runs. Without verified claims the API answers `401`, so a deployment without the authorizer is closed, not open. The local backend uses fixed tokens instead (§2.2).
- **Authorization**: `callerSub` from `requestContext.authorizer.jwt.claims.sub`; every event-scoped operation loads the event and checks `ownerId`.
- **Input validation**: request schemas, size limits (import ≤ 1 MB, batch RSVP ≤ 50), `IV-*` rules, budget clamping.
- **Least-privilege IAM** (§11.4); no wildcard resources except where a service requires it. The deployment identity cannot extend its own permissions.
- **No long-lived credentials**: AWS access is by `aws login` (temporary) and execution roles. The scripts refuse the root user and print neither account ID nor user name.
- **Internal routes**: the workflow tasks and the cleanup are functions without a public address. Only the state machine and `ApiFunction` may call them.
- **Browser** (M7): sign-in with SRP, so the password does not leave the browser. The access token (60 minutes) and the refresh token (7 days) are in the local storage, where scripts of the page could read them. Therefore the built page has a strict content security policy: only its own scripts run, and data goes only to the API and to Cognito. React escapes all texts; the CSV export disarms cells that a spreadsheet would run as a formula. Signing out revokes the refresh token and empties the storage.
- **Data protection**: TLS in transit; DynamoDB encryption at rest; no secrets in the repo (Cognito pool/client IDs are public configuration). Guest names and dietary notes are personal data: logs and history entries contain IDs, never names or notes. The logger drops fields that are not on its list (tested with the sample wedding).

---

## 13. Testing & Debugging Strategy

> **Verification policy**: tests are reported as passing only after they have actually been executed against implemented code.
>
> As of the release audit (2026-12-19), Layers 1–7, 9–12 and the local part of 13 are implemented and passing (`81` files, `1356` tests: domain `73`, validator `68`, optimizer `158`, persistence `378`, backend `413`, infra `126`, web `140`). The results on AWS are from before the audit: Layer 10 also passes against DynamoDB in AWS (§13.4). The deployed part of Layer 13 passes too (§13.5). Layer 8 was run locally with `npm run bench:optimizer`. Layer 14 passes with the backend in AWS, with the app on this computer and on the hosted site (§13.6).

Installed: ESLint 10 (`eslint`, `@eslint/js`, `globals`), Vitest 5 (`vitest`), `fast-check` (`^5.0.1`), `aws-sdk-client-mock` (`^4.1.0`, M5), `jsonata` and `yaml` (M6, to run the state machine and read the template), React Testing Library with jsdom and Playwright (M7).

**Always `await fc.assert(...)`** in an `async` test: in `fast-check` 5 it returns a promise, even for synchronous properties. Without the `await`, a failing property becomes an unhandled rejection: the run still exits with code `1`, but the test itself is listed as passed. ESLint enforces the `await` in every JavaScript file, also for `fc.sample` and `fc.statistics`. It recognises the calls by the name `fc`, so it also requires the import form `import * as fc from 'fast-check'`.

**A property must be able to fail.** Two guards check this in the validator tests: the five properties of `validator.property.test.js` must fail on 17 deliberately broken validators, and the properties in `arbitraryPlans.property.test.js` must have met every violation code and every lock rejection reason.

Optimizer test files (M4):

| Area | Files |
| :--- | :--- |
| Shared helpers | `test/helpers/` (builders, a solver harness with oracle scoring and validation, an oracle for tags, messages and summaries, rich and RSVP-churn scenarios) |
| Module unit tests | `test/unit/` — `prng`, `options`, `state`, `legality`, `moves`, `incrementalScoring`, `constructive`, `annealing`, `seatAssigner`, `explainer`, `planDiff`, `reoptimizer` |
| End-to-end | `test/unit/optimizeSeating.test.js`, `test/unit/reoptimizeSeating.test.js`, `test/unit/explanationCoverage.test.js` |
| Properties | `test/property/optimizer.property.test.js` |
| Determinism | `test/determinism.test.js` |
| Benchmark | `test/benchmark/wedding400.bench.js` (a plain Node script, not a Vitest file) |

| # | Layer | Tool | What is tested | Milestone |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Domain unit** | Vitest, fast-check | Factories, `IV-01`..`IV-06`, ID helpers (deterministic import IDs), relationship normalization, canonicalization, sample-wedding generator determinism and statistics (400 confirmed, overlap guests, warm demand > supply), the `EXPLANATION_TAG` values, and (property-based) explanations passing through factories and canonicalization unchanged. Canonical order of malformed entries. | M2, M4 |
| 2 | **Hard-constraint verification** | Vitest, fast-check | One failing and one passing fixture per `HC-01`..`HC-07` and per violation code; compound wheelchair+warm; locked non-wheelchair guest in wheelchair seat; `slotType` mismatch. Property-based: on arbitrary plans, the validator reports exactly the violations that an independent oracle finds. | M3, M4 |
| 3 | **Feasibility** | Vitest, fast-check | `AC-02` cases (`F1`–`F5` with exact deficits), clique proofs `F6`–`F8`, warnings, locked-seat accounting, and `F1`–`F5` against brute force on every small conflict-free instance (§7.1). | M3, M4 |
| 4 | **Soft-preference scoring** | Vitest | Hand-computed fixtures for each `SP-*`, applicability/normalization (score ∈ [0,100] for random weights), same-family friend edges excluded, `delta` vs full recompute equality (the deltas live in the optimizer's `state.js` and are tested in M4, §2.1). | M3 (deltas M4) |
| 5 | **Property-based** | fast-check | (a) Any optimizer output on random small valid instances passes `validatePlan`; (b) `F1`–`F5` agree with a brute-force solver on tiny conflict-free instances (confirms the exactness claim, §7.1); (c) `INFEASIBLE` is only returned when brute force finds no solution; (d) scores always in [0,100]; (e) move operators preserve invariants. M4 adds: (f) optimizer outcomes agree with brute force (feasible ⇒ `SUCCEEDED`; `NO_SOLUTION_FOUND` ⇒ no plan exists and `searchCompleted`); (g) incremental score = full recomputation; (h) the fast pre-screen agrees with the registry, and rejected moves do not change state; (i) annealing never loses feasibility, and its best score never falls below any accepted state; (j) `INCREMENTAL` after declines always succeeds and keeps valid locks; (k) feasible but difficult instances (full tables, dense conflicts) are never reported as infeasible, and end without a plan only when the budget runs out (`searchCompleted: false`); (l) every seated guest has at least one valid explanation tag and a summary, and all tags and texts match an independent oracle; (m) on arbitrary plans, the validator's violations equal an independent oracle's, in any input order; (n) the lock audit accepts exactly the locks that can hold together, and `F1`–`F8` stay sound (without conflicts: exact) around them. | M3–M4 |
| 6 | **Optimizer unit** | Vitest | PRNG sequence (BigInt reference), source hygiene (no `Math.random`/`Date.now`), options, state bookkeeping, legality per `HC-01`..`HC-07`, each move operator (locks, coverage, rejected-move integrity), incremental scoring against `scorePlan` per move kind, constructive ordering, MRV, eviction/chain repair, backtracking and budget exhaustion, annealing (acceptance, cooling, calibration, restart streams, best retention, safety timeout), seat assigner (wheelchair seats, locked seats, baseline seats, family adjacency), explanation tags and summaries, `PlanDiff`, retention reasons, and end-to-end outcomes (`AC-02`, `AC-03`, `AC-04`). | M4 |
| 7 | **Determinism** | Vitest | Same seed → deep-equal output (in-process and in a child process); shuffled input → same output; different seeds → valid outputs; `SAFETY_TIMEOUT` sets `deterministic: false` (injected clock). | M4 |
| 8 | **400-guest benchmark** | Node script (`npm run bench:optimizer`) | Sample wedding, `FULL` and `INCREMENTAL`: median and p95 compute time over ≥ 5 seeds, iterations, score, `terminationReason`; record Node version and machine. Results are logged in `DEVELOPMENT_LOG.md` only when actually run; compared against `NFR-01`/`NFR-02` targets; used to set `OD-01` budgets. Repeat on the deployed Lambda in M6. | M4, M6 |
| 9 | **Incremental RSVP** | Vitest | `AC-06` scenario; locked-invalid cases; newly confirmed wheelchair+warm guest requiring repair; surge above capacity → `INFEASIBLE`; churn metric correctness. | M4 |
| 10 | **DynamoDB repository** | Vitest, fast-check, `aws-sdk-client-mock`; the actual DynamoDB service in M6 (§13.4) | One contract for the table port and all repositories, run on the in-memory table and on the DynamoDB adapter (real SDK client, fake HTTP endpoint): conditions, `409` mapping, transactions (all or nothing, ≤ 100 actions, no duplicate items), pages, snapshot consistency, staged plans (`STAGING → DRAFT → ACTIVE`, `ABANDONED` never activatable), import resume, purge. Property-based: both adapters answer random sequences of operations alike. Unit: the exact SDK requests, batch writer chunking, `UnprocessedItems` retry and backoff with an injected clock, failure reporting. | M5, M6 |
| 11 | **Backend integration** | Vitest, fast-check (in-memory table, in-process workflow) | Every route with `401`, `403` and `404`; validation errors (`400`/`422`) that write nothing; every value of every request body replaced by 14 other kinds of values, which must never lead to `500`; batch RSVP atomicity (`AC-07`); import idempotency and resume (`AC-10`); activation checks (`AC-09`); tasks: repetition, outcome mapping, payload size (`AC-11`), failures during staging (`AC-08`). **Fault injection**: each single database call of an operation fails in turn, once before and once after it took effect; the result is always complete or unchanged, and never a false success. The planner's workflow from an empty event to a manual adjustment, also on the DynamoDB adapter. The 400-guest wedding. Property-based: random sequences of requests keep the event consistent. Local server over HTTP. | M5 |
| 12 | **Frontend component** | Vitest + RTL, jsdom | The whole app, rendered against the real backend code in one process; only the network and Cognito are replaced. Sign-in, new password, end of a session, overview, search and filters, adding guests and tables, importing files, optimization with polling, an impossible event, a lost connection, late RSVPs with `PlanDiff`, an edit conflict, outdated plans, locks, refused moves, history. Changes that were stored although their answer or the new data got lost, changes by somebody else on every screen, and answers about older data (`freshness.test.jsx`). Unit: API client (every error status, retries, renewed token, uncertain changes), Cognito errors, pure functions, content security policy. Elements are found by role and label. Every test also fails if React reports a mistake, such as two list entries with the same key. | M7 |
| 13 | **AWS integration** | Local: Vitest (`infra/test`), SAM CLI, IAM Access Analyzer. Deployed: `npm run smoke:aws` | Local: template rules (data protection, routes, roles, boundary, retention, tags), the state machine against the local runner, the bundles as Lambda loads them, the whole application on replaced services, the identity check. Deployed: `sam validate --lint`; authenticated CRUD; import sample wedding; run optimization end-to-end through Step Functions; verify terminal status, DynamoDB items, CloudWatch logs; deliberately infeasible event → `INFEASIBLE`; measure deployed timings. | M6 |
| 14 | **End-to-end** | Playwright with Chrome (`npm run e2e:web`) | Sign in → create event → load sample wedding → optimize → dashboard shows 400 seated → confirm a late family → incremental re-optimize → activate → verify diff (§13.6). This flow is also the demo-video script (`DR-03`). | M7 |

### 13.1 Debugging Protocol

1. **Reproduce** — capture the failing input (event snapshot export, seed, options, job ID / execution ARN, request ID) and reproduce locally; for optimizer issues, reproduce with the pure package and the same seed.
2. **Isolate the module** — use the module boundaries: `domain` (data), `validator` (rule), `optimizer` (search), `persistence` (storage), `backend` (orchestration), `infra` (permissions/config), `apps/web` (UI). Check Step Functions execution history and CloudWatch logs by `jobId`.
3. **Find the root cause** — explain *why* it fails (not only where); confirm with a minimal failing test.
4. **Smallest safe fix** — change only the responsible module; do not weaken hard constraints, validation or outcome classification to make a test pass.
5. **Regression test** — add the minimal failing case (fixed seed for optimizer issues) to the suite.
6. **Re-run relevant tests** — the affected package's tests.
7. **Run broader tests** when the fix touches shared code (`domain`, `validator`, persistence keys) or contracts: full workspace tests, determinism and benchmark suites.
8. **Update documentation** — record the issue, cause, fix and actual test results in `DEVELOPMENT_LOG.md`; update requirements/architecture if behaviour or contracts changed.

### 13.2 Reproducible Test IDs

The seating depends on the entity IDs, because the optimizer sorts its input by ID (§8.2). With random IDs, a backend test sees another seating in every run, and a failure cannot be repeated. Therefore:

- `createTestBackend` (`packages/backend/test/helpers/backend.js`) injects `createTestIds()`: the ID generator of production, with a fixed time and a counter instead of random bits. The n-th ID of a test is the same in every run and on every computer. IDs of imported records follow from the event ID, so they are fixed too.
- Every test backend has its own generator, clock and table. Nothing is shared between tests, so their order does not matter.
- Records that a test stores directly take their ID from `backend.newId`.
- The property test draws the seed of its IDs from `fast-check`. So it still sees many different seatings, and a failure can be repeated with the printed input. Two fixed sequences of requests come first. They reach every outcome that the test must have seen, whatever seats the optimizer chooses; random sequences alone missed the rarest one now and then.
- **Production is unchanged**: without an injected generator, `createIdGenerator` uses the current time and `crypto.getRandomValues`.

`packages/backend/test/unit/reproducibleTests.test.js` checks all of this. The other packages already used fixed IDs. Request IDs stay random; they are not stored.

### 13.3 Smoke Test

`npm run smoke:backend` starts `dev-server.js` as a developer would, on a free port, and works through the API over HTTP: 19 steps on an empty server (sign-in, access, validation, all record types, job, activation, late RSVP, re-optimization, locks, moves, history, infeasible event, deletion) and 8 steps with the sample wedding (complete plan, RSVP changes, incremental plan, difference, swap by hand, activation of a stale plan). The checks are in `smokeChecks.js`, because `npm run smoke:aws` asks the deployed backend the same questions (§13.5). It needs no preparation, stops its servers and exits with `1` on the first difference of a part.

### 13.4 DynamoDB Verification in M6

**Decision (project owner, 2026-12-18)**: the DynamoDB adapter is verified in M6 against the **actual DynamoDB service**, through the AWS SDK, on a **temporary development table** in the project's AWS account. Docker, Java and DynamoDB Local are not installed.

- **Scope**: the repository contract (`packages/persistence/test/contract/`) that both adapters already pass locally: conditions, transactions, pages, snapshots, staged plans, import and deletion.
- **When**: first in M6, before the application is deployed on the adapter.
- **Table**: keys, GSI and on-demand billing as in §5, with a name that cannot be confused with an application table. It holds generated test data only and is deleted after the check.
- **Credentials**: from the default chain of the AWS SDK (for example an AWS CLI profile), never from a file in the repository.

**Status: passed** on 2026-12-19: all 110 tests of `npm run test:dynamodb-aws` in `ap-south-1`, in 145 s from the development computer, without a change to the adapter. The table was deleted afterwards. How it works:
1. `infra/scripts/test-dynamodb-aws.js` checks the identity and region, creates the table `shaadi-contract-test-<random>`, waits until it is active, runs the tests and deletes this one table, also after a failure or Ctrl+C. `npm test` never reaches AWS: the Vitest project exists only with the name of such a table.
2. All tests share the table. `createTablePart` (`test/helpers/sharedTable.js`) puts a prefix before the partition keys, so that each test sees an empty table. The whole contract also runs through it in `npm test`, on the fake endpoint.
3. `GSI1` follows the table with a delay. Before a query on the index, `createTablePart` waits until the index has the test's own writes.
4. Besides the contract, `dynamoDbAws.test.js` checks what no test double can show: the page limit of 1 MB, 100 actions in one transaction, ten simultaneous changes to one version, and a plan with 400 seats. DynamoDB cannot be told to leave requests unprocessed, so that part holds back requests itself.

`npm run test:dynamodb-local` stays as an option for contributors who have DynamoDB Local. It is not part of the plan and has never been run.

### 13.5 Deployed Smoke Test

**Status: passed** on 2026-12-19: 36 steps in the first run and 58 steps with `-- --rounds=10` (M6), 37 steps in M7. `npm run smoke:aws` (`infra/scripts/smoke-aws.js`) reads the outputs of the stack and needs nothing else.

- **Sign-in**: creates two temporary Cognito users without sending mail; requests without a token or with a changed one must fail; CORS, for preflights and for real answers.
- **API**: the checks of §13.3, with a new event and with the sample wedding, which here is imported, optimized and activated through the API.
- **Behind the API**: reads the active plan from DynamoDB and validates it on this computer (`HC-01`..`HC-07`); every job must be one successful execution with small payloads.
- **Failure**: deletes an event while its job runs. The execution must break off through `MarkJobFailed`, and no job, plan or seat may be left.
- **Rounds** (only with `-- --rounds=N`): repeats the 400-guest workflow N times and then starts four jobs at once (§10.5).
- **Measurements**: API times as seen from this computer, execution and state times, solver time, and the durations, cold starts and memory that Lambda reports. The last results are in §10.5.
- **End**: deletes its events, waits until their records are gone, and deletes its users, also after a failure.

### 13.6 Browser Test

**Status (2026-12-19): passed, 24 of 24 steps**, on the hosted site `https://main.d2q3x1flukypfm.amplifyapp.com` with the deployed backend. The same test also passes with the production build on `http://localhost:5173`. `npm run e2e:web` (`infra/scripts/e2e-web.js`) replaces nothing: it uses Chrome, Cognito, API Gateway, Step Functions and DynamoDB.

- **Sign-in**: a wrong password, replacing the temporary password, the requested address after signing in, a reload with a stored session.
- **Event**: creates an event, loads the sample wedding, and compares the overview, guests and tables with the API.
- **Optimization**: the feasibility check, a `FULL` job and an `INCREMENTAL` job. Each must be a successful execution in Step Functions, and the app must not ask for it more often than every 500 ms. Every seat in the stored plan is checked, and the drawings must show the same number of guests.
- **Late family**: 4 pending guests confirm together. The app must call the plan outdated. The script compares the tables of all guests by itself and expects the same numbers on the screen: in seven complete runs, 399 or 400 of 400 guests kept their table.
- **End**: every screen fits on a phone (390 pixels), no tokens are left after signing out, the browser reported no errors, and the API refused nothing unexpected. The temporary user and event are deleted, also after a failure.

---

## 14. Architecture Decision Records

1. **ADR-001 — JavaScript (ESM) + JSDoc instead of TypeScript.** Project requirement; zero-transpile execution with JSDoc-based editor type checking.
2. **ADR-002 — DynamoDB single-table design with one GSI** *(revised 2026-12-18)*. All per-event access is within the event partition with strongly consistent reads; one GSI lists an owner's events. The second GSI and guest/plan/job GSI keys were removed to avoid eventually consistent reads and unnecessary write amplification.
3. **ADR-003 — API Gateway HTTP API.** Lower cost/latency than REST APIs and native JWT authorizers. Its 30 s integration limit is why no optimization runs synchronously.
4. **ADR-004 — Step Functions Standard workflow for optimization** *(revised)*. Validation, feasibility branching, compute, verification and finalization as separate idempotent tasks with retries and failure handling, decoupled from the 30 s API limit.
5. **ADR-005 — Constructive most-constrained-first + simulated annealing.** Pure-JS, dependency-free, deterministic under iteration budgets; avoids native MIP/CP solvers in Lambda. Trade-off: no optimality guarantee and possible `NO_SOLUTION_FOUND` on hard instances.
6. **ADR-006 — Non-wheelchair guests may use unused wheelchair seats.** Matches venue practice (removable chairs) and avoids wasted capacity; `HC-03` still reserves wheelchair seats for wheelchair users.
7. **ADR-007 — AWS SAM for IaC.** Concise serverless definitions, esbuild bundling, `sam local`.
8. **ADR-008 — Staged plan persistence; references-only workflow payloads** *(new)*. Plans are written as `STAGING`, verified complete and valid, then marked `DRAFT`; only `DRAFT`/`ARCHIVED` plans can be activated, via a conditional transaction. Large data never passes through Step Functions (256 KiB limit).
9. **ADR-009 — Iteration-based search budgets with a separate safety timeout** *(new)*. Deterministic results under identical inputs; the wall-clock safety timeout is a non-deterministic backstop whose use is recorded.
10. **ADR-010 — Event `dataVersion` for stale-plan detection** *(new)*. One monotonically increasing counter per event, bumped atomically with every seating-input change, recorded on each plan; activation re-validates and conditions on it. Since the release audit (2026-12-19), each job also records the version that its feasibility report belongs to, so that an old `INFEASIBLE` is not shown as the state of the event.
11. **ADR-011 — Deterministic, create-only bulk import** *(new)*. IDs derived from `externalId` prevent duplicates despite non-atomic `BatchWriteItem`; existing entities are skipped; imports are resumable by `importId`.
12. **ADR-012 — Incremental scoring in the optimizer, registry-confirmed moves** *(M4)*.
    - **Decision**: soft-preference deltas live in `optimizer/src/state.js` rather than as validator `delta(state, move)` methods. Every search move passes a fast index-based pre-screen **and** the validator's `checkMove` registry before it is applied.
    - **Why**: the validator cannot depend on optimizer state (§2), and the validator stays the single reference. Tests check the deltas against `scorePlan`. The final `validatePlan` postcondition is kept as an independent safeguard.
    - **Trade-off**: a new preference needs an accumulator term in `state.js` as well as its validator module.
13. **ADR-013 — `INFEASIBLE` only from `F1`–`F8`; a search without a result is `NO_SOLUTION_FOUND`** *(M4 follow-up, resolves `OD-09`)*.
    - **Decision**: only `checkFeasibility` produces `INFEASIBLE`, before any search. When the search ends without a plan, the outcome is `NO_SOLUTION_FOUND`, even if the backtracking examined the whole space. `diagnostics.searchCompleted` records whether it did. Requirements §4, `AC-03` and the result API are unchanged.
    - **Why**: an `F1`–`F8` proof names the failing check, the deficit and the guests involved, so it can be verified without trusting the optimizer. An exhausted search has no such evidence, and its conclusion holds only for the current locks.
    - **Trade-off**: some inputs that the search has shown to have no plan are still reported as `NO_SOLUTION_FOUND`. Clients that need the distinction read `searchCompleted`.
14. **ADR-014 — One generic explanation tag as the fallback** *(M4 follow-up, resolves `OD-10`)*.
    - **Decision**: the domain's `EXPLANATION_TAG` gains `GENERAL_PLACEMENT`. `buildExplanations` uses it alone, only when no specific tag applies. `SeatAssignment` keeps its shape and its `[]` default, so existing data stays valid.
    - **Why**: `AC-14` requires at least one tag per assignment, and the tag must not claim more than the solver knows. `BEST_AVAILABLE_SEAT`, the name first proposed in M4, would have implied optimality. A text such as "no preference applies" would be false for a guest whose preference was missed.
    - **Trade-off**: the fallback tells the planner only that the seat is valid. It does not say which preference was missed or which conflict mattered.
15. **ADR-015 — The explanation summary is an extra field of the optimizer's assignments** *(M4 finalization, completes `AC-14` at optimizer level)*.
    - **Decision**: each assignment of a `SUCCEEDED` result carries `explanationSummary`, one sentence made of the same clauses as its tag messages (§8.6). The domain's `SeatAssignment` and `createSeatAssignment` are unchanged.
    - **Why**: `AC-14` asks for a summary on optimizer output only. A domain field would need a default for assignments that were made by hand or stored earlier. Because tags and summary share their clauses, they cannot contradict each other, and the summary cannot claim a reason that has no tag.
    - **Trade-off**: `createSeatAssignment` drops the field, so M5 must copy it when it stores a plan. A summary with many reasons gets long; the UI can show the tag messages as a list instead. *(Superseded in part by `ADR-016`: the domain has the field since M5.)*
16. **ADR-016 — Three additions to the domain entities** *(M5)*.
    - **Decision**: `SeatAssignment.explanationSummary` (default `null`), `Relationship.version` and `updatedAt`, and `ImportJob.documentHash` (default `null`).
    - **Why**: a stored plan must keep its summaries (`AC-14`), and a factory that drops them invites mistakes. Relationships can be edited, so they need the same protection against lost updates as every other record. The hash detects an import ID that is reused for another document, which would otherwise look like a successful repetition.
    - **Trade-off**: none for existing data; all additions have defaults, and no data had been stored before.
17. **ADR-017 — One set of repositories on a table port with two adapters** *(M5)*.
    - **Decision**: the repositories are written once, against a small port (`get`, `query`, `count`, `write`, `transact`, `batchWrite`) that knows conditions but no DynamoDB syntax. `dynamoTable.js` translates it for the AWS SDK; `inMemoryTable.js` evaluates it in memory.
    - **Why**: the plan was to have separate in-memory repositories for the service tests. They would have repeated every condition and transaction, and the tests would have proven nothing about the real ones. Now the tests run the code that will talk to DynamoDB, up to the last layer, and one contract and one property test compare the two adapters.
    - **Trade-off**: the adapter must be verified against DynamoDB itself. The test doubles are written from the AWS documentation, so a wrong assumption about DynamoDB could be in both. *(M6: verified against DynamoDB on 2026-12-19, §13.4.)*
18. **ADR-018 — Activation never decides silently** *(M5, confirmed by the project owner on 2026-12-18)*.
    - **Decision**: a stale plan that is still valid is activated only with `acceptStale: true`, and an archived plan only with `restoreArchived: true`. A plan with violations cannot be activated at all.
    - **Why**: `AC-09` asks for `422` when a stale plan has become invalid, but leaves open what happens when it is still valid. Such a plan may be worse than a new one, and the planner should know. A double click or an old browser tab must not bring back an old plan.
    - **Trade-off**: one more confirmation in the UI (M7). Jobs with `activateOnSuccess` never accept a stale plan; it stays a draft.
19. **ADR-019 — Own bundling with esbuild; SAM only packages** *(M6)*.
    - **Decision**: `infra/scripts/build-lambda.js` makes three bundles (`api`, `workflow`, `cleanup`), and the functions use `SkipBuild`.
    - **Why**: SAM's esbuild support installs the dependencies of one folder from the npm registry. The `@shaadi/*` packages exist only in this workspace. The own step also uses the versions of the lock file, keeps class names (Step Functions matches `PartialWriteError` by name) and can refuse development code.
    - **Trade-off**: `sam build` alone is not enough; `npm run aws:build` does both steps.
20. **ADR-020 — The state machine uses JSONata** *(M6)*.
    - **Decision**: `QueryLanguage: JSONata`, with `Output` expressions instead of `ResultSelector` and `ResultPath`.
    - **Why**: the results of the tasks are merged into one flat object, as in the local runner, so the tasks need no change. The same expressions run in the tests with the `jsonata` package.
    - **Trade-off**: one more expression language in the project, in a handful of short expressions.
21. **ADR-021 — API Gateway knows methods, the router knows routes** *(M6)*.
    - **Decision**: one gateway route per method on `/api/v1/{proxy+}`, and one for the public health check.
    - **Why**: the 46 routes stay defined once. With a route for `ANY`, the authorizer would also refuse the CORS preflights of the browser; without a route for `OPTIONS`, API Gateway answers them itself.
    - **Trade-off**: unknown paths are known to be wrong only in the function, after sign-in. API Gateway's metrics are by method; the access log and the function log have the details.
22. **ADR-022 — A deployment identity with a permissions boundary, never the root user** *(M6)*.
    - **Decision**: the IAM user, its policies and the boundary are a separate stack that the account owner deploys once. Access is by `aws login`, without access keys. The scripts refuse the root user.
    - **Why**: nothing can limit the root user. A deployer that can write roles is an administrator in disguise, unless every role it creates has a boundary it cannot change. With administrator permissions, a mistake in a script could reach things outside this project.
    - **Trade-off**: one manual setup, and a new service in the template may need a new permission there first.
    - **Audit (2026-12-19)**: the HTTP API and the user pool are limited by tag and by CloudFormation instead of being open for the whole region (§11.4).
23. **ADR-023 — Amplify Hosting without Git, with the app in the identity stack** *(M7)*.
    - **Decision**: the account owner's identity stack creates the Amplify app and its branch. The deployer uploads finished builds with `CreateDeployment` and `StartDeployment`.
    - **Why**: the project has no hosted Git remote, and connecting one would give an outside service access. `amplify:CreateApp` cannot be limited to one app, so a deployer with this permission could create any number of them. Uploading can be limited to one app and one branch.
    - **Trade-off**: no build on every commit. The owner has to update the identity stack once before the first upload.
24. **ADR-024 — Own sign-in page with SRP, tokens in the local storage** *(M7)*.
    - **Decision**: the sign-in page belongs to the app and uses `aws-amplify/auth` with `USER_SRP_AUTH`. The tokens stay in the local storage. Only `auth/cognito.js` may import `aws-amplify`.
    - **Why**: no callback addresses, no further Cognito domain and no change of the backend. A reload keeps the session. Other storage in the browser would not protect much more, because a script in the page could use the tokens anyway; the content security policy is what keeps such scripts out (§12).
    - **Trade-off**: no sign-up and no "forgot password" page. The pool has no self-service sign-up, so planners are created by the administrator.
25. **ADR-025 — The web app displays, the backend decides** *(M7)*.
    - **Decision**: React with a few own hooks and one shared data provider for each event, without a state or data-fetching library. Whether a plan is valid, outdated or possible is always an answer of the API. The only rule check in the browser is the preview of a manual move.
    - **Tests**: the component tests render the whole app against the real backend code (`createApi`, in-memory table) in one process. Only `fetch` and Cognito are replaced.
    - **Why**: mocked answers would only repeat what the author of a test believes about the API. With the real code, a changed field breaks a test.
    - **Trade-off**: the web tests import a test helper of `packages/backend`. ESLint allows this for `apps/web/test` only, never for the app.

---

## 15. Development Milestones

| Milestone | Scope | Key deliverables | Status |
| :--- | :--- | :--- | :--- |
| **M1** | Architecture & docs | Four authoritative documents; Task 2 independent review | **Completed** (review 2026-12-18) |
| **M2** | Monorepo scaffolding & domain | npm workspaces, `eslint.config.js` boundaries, `vitest.config.js` projects, `packages/domain` (enums, models, IDs, `IV-*`, canonicalization, utilities, `generateSampleWedding`) + tests | **Completed** (2026-12-18) |
| **M3** | Validator | `F1`–`F8`, `HC-01`..`HC-07` registry, `SP-01`..`SP-05` + normalization, `validatePlan`, `validateAdjustment` + unit/property tests | **Completed** (2026-12-18) |
| **M4** | Optimizer | PRNG, state, constructive + repair, annealing (relocate/swap/family-block), seat assigner, re-optimizer, diff, explanations + determinism tests + 400-guest benchmark | **Completed** (2026-12-18; local benchmark, times on Lambda in §10.5) |
| **M5** | Persistence & backend | Repositories, batch writer, transactions, staged plans, import, services, HTTP router, Step Functions task handlers, local backend, smoke test, 400-guest measurement + tests | **Completed** (2026-12-18; verified on AWS in M6) |
| **M6** | AWS infrastructure | Lambda entry points that connect `createApi`, `createWorkflowTasks` and `createEventCleanup` with AWS; `template.yaml`, ASL definition, Cognito, IAM, deployment identity; verification of the DynamoDB adapter on a temporary development table (§13.4); dev deployment; AWS integration tests. Amplify (`amplify.yml`) moved to M7, where there is something to host | **Completed** (2026-12-19): deployed to `ap-south-1`; DynamoDB adapter, API and 400-guest workflow verified on AWS and measured |
| **M7** | Frontend | Auth, events, guests/families, tables/zones, import + sample wedding, dashboard, optimize/re-optimize, batch RSVP, activation, diff summary + component tests; also manual moves and locks, history, explanations, CSV export and the browser test; Amplify Hosting | **Completed** (2026-12-19): online at `https://main.d2q3x1flukypfm.amplifyapp.com`; the workflow of a planner is verified in Chrome on the hosted site with the deployed backend (§13.6) |
| **M8** | Integration & submission | Security audit of the history, README, writeup (`DR-02`), demo video (`DR-03`), public repo (`DR-01`) | In progress (2026-12-19): documents ready, repository public; video and form open |

### 15.1 Hackathon Delivery Plan

The submission form closes at **midnight IST, 20 Dec 2026** (`OD-08`). The critical path is M2 → M3 → M4 (pure core, testable without AWS) in parallel with M6 scaffolding, then M5 → M7 → M8. If time runs short, cut in this order and never cut `P0`: `P2` items → event deletion → CSV import parsing → visual diff view → history → explanations UI → CSV export → manual adjustments/locking. The writeup and demo video (`DR-02`, `DR-03`) must be reserved time on the final day.

---

## 16. Web App (`apps/web`)

**Status (2026-12-19)**: finished for `P0`; verified in Chrome against the deployed backend from `localhost` and from `https://main.d2q3x1flukypfm.amplifyapp.com` (§13.6). How to start it is in [PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#web-app).

### 16.1 Structure

React 19, Vite, Tailwind CSS 4, React Router, JavaScript ESM. The app uses `@shaadi/domain` (names, limits) and `@shaadi/validator` (preview of a move), never the optimizer.

| Folder in `apps/web/src` | Content |
| :--- | :--- |
| `api/` | `client.js`: the only place with `fetch`. `seatingApi.js`: one function for each API route in use. |
| `auth/` | `cognito.js` (the only import of `aws-amplify`), `localAuth.js` (local backend, never in a production build), `AuthContext.jsx` |
| `state/` | `EventData.jsx`: the data of one event, shared by its screens, and the job that is running. `Notices.jsx`: short messages. |
| `lib/` | Functions without React: view of the seats, drawing of a table, labels, polling, CSV, import files, error texts |
| `components/`, `pages/` | Building blocks and screens |

### 16.2 Screens

| Address | Screen | Content |
| :--- | :--- | :--- |
| `/login` | Sign-in | Email and password; replacing a temporary password |
| `/events` | Events | List and creation of weddings |
| `/events/:id` | Overview | Guests, seats, plan status and score, next useful step; import of a file or of the sample wedding |
| `…/guests` | Guests | Search and filters; adding, changing and deleting guests and families; friends and conflicts |
| `…/tables` | Tables | Zone, seats, wheelchair seats, occupancy; adding, changing, deleting |
| `…/seating` | Seating plan | A drawing of every table with its guests, search, filters, reasons for a seat; move, swap and lock; CSV export |
| `…/optimize` | Optimize | Feasibility check, `FULL` or `INCREMENTAL` job, its state, the result |
| `…/rsvp` | Late RSVPs | Changing the answers of a family together, then re-optimizing |
| `…/plans/:planId` | Plan | Validation, score and differences to the previous plan; activation |
| `…/history` | History | Plans and changes |

### 16.3 Requests and Sign-In

1. The app signs in directly at Cognito with SRP. The API gets the access token as a bearer token.
2. After a `401`, the client renews the token once and repeats the request. If that fails too, the app shows the sign-in page with a reason, and returns to the same address afterwards.
3. `429` is repeated up to twice. Reading is also repeated after `502`, `503`, `504` or a lost connection; the feasibility check and the validation of a plan count as reading. Writing is not repeated, because the first attempt may have been successful.
4. **A lost answer is not a refusal.** After a change without an answer, with an error of the gateway, with `INTERNAL_ERROR` or with an unreadable answer, nobody knows whether it was stored (`ApiError.isUncertain`). The app then says exactly this instead of "not saved", and loads the data again, so that the planner can look before a second attempt. Every other error of the backend means for sure that nothing was changed.
5. `409` means that somebody else was faster: the app loads the current data and keeps what the user has entered or chosen. `422` shows the reasons of the backend.
6. After a change, the app loads the affected parts again. If this fails, the change still counts as saved, and a notice with "Try again" says that the page may show older data. Answers are numbered, so a slow old one never replaces newer data.
7. A running job is read every 1.5 seconds until it has ended, also after a reload and on every screen of the event. The app shows the state that the backend reports and the time that has passed, never a percentage. Then it loads all data of the event, because the job may have seated guests whom this page does not know yet.

### 16.4 What the Backend Decides

- "Valid" comes from `POST /plans/:planId/validate`, which checks the plan against the current data. "Outdated" comes from `isStale`.
- The first plan of an event is activated by the job (`activateOnSuccess`). Every later plan stays a draft until the planner accepts it. The planner can choose otherwise before starting.
- An outdated but valid plan needs a second confirmation (`acceptStale`, `ADR-018`). An invalid one cannot be activated.
- The differences after a re-optimization are the stored `PlanDiff`.
- A manual move is previewed with `validateAdjustment`. The preview does not block the button; the API has the last word.
- A job without a plan, and a feasibility check, speak about one data version (`inputDataVersion`). After the next change of the event, the app shows neither their numbers nor their reasons, only that there was such a result. Jobs without this field count as old.
- The checks leave out the locked seats of the active plan and their guests. The app says so next to the numbers, and that unlocking may help if there is no plan.
- Seats that a deleted or smaller table has lost belong to nobody. Their guests are shown as waiting for a seat until the next optimization. Guests who are no longer coming keep their seat in the stored plan until then, but do not count as seated.
- Messages of the backend name guests, tables and families by their IDs. The app replaces them with the names that it has loaded. An ID that it does not know stays, for example the ID of a deleted table.

### 16.5 Limitations

- No screens for deleting an event (the API can), signing up or resetting a password.
- Only JSON files can be imported. CSV files cannot (`P1`).
- The tables are in a list of drawings, not on a map of the room (`P2`).
- Changes by other people appear after a reload, an optimization or a feasibility check, or when a conflict shows them. They are never overwritten, because every change names the version that it starts from.
- Creating a single record is not idempotent. If the answer gets lost, the app says that the result is not certain, and the planner has to look.
- The import buttons are there only while an event has no guests. After an import that stored only a part, they are gone when the page is loaded again. The API can continue the import (§5.7).
- The result of a re-optimization appears below the RSVPs only while that page stays open. Afterwards it is on the pages Optimize and History.
- While an outdated plan breaks a rule, seats can be locked, but guests can be moved by hand only if the move repairs the plan completely (§10.3).
- No formal accessibility audit. Tested: use of labels and roles, one phone width. Browser tests run in Chrome only.
