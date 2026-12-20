# Shaadi Seating Solver — Project Requirements

> **Related Documents**: [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) | [ARCHITECTURE.md](./ARCHITECTURE.md) | [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md)
>
> **Last reviewed**: 2026-12-19 (M7 completed — web app finished for `P0`, online and verified on the hosted site). **Completed** in §1 means: implemented in the backend and the web app, deployed, and tested. Acceptance results are in §7.3 (optimizer), §7.4 (backend), §7.5 (AWS) and §7.6 (web app). M7 changed no requirement definition, constraint rule, weight, priority or acceptance criterion.

---

## 0. Priority Legend & Official Traceability

| Priority | Tier | Meaning |
| :--- | :--- | :--- |
| `P0` | **Essential MVP** | Required for the hackathon submission. Never cut. |
| `P1` | **Important Enhancement** | Planned; built after all `P0` work is working end-to-end. First to be cut if time runs out (in reverse listed order). |
| `P2` | **Optional Stretch** | Preserved product vision; post-MVP unless time remains. |

### 0.1 Official Winter Hacks Brief → Requirement Traceability

The official brief (see [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md#official-winter-hacks-problem-statement)) is the only source of *official* requirements. Everything not listed in this table is a **project design decision**, not an organizer requirement.

| Official brief element | Covered by |
| :--- | :--- |
| Seat **400 guests** at a winter wedding | `FR-08`, `HC-05`, `NFR-01`, `AC-04`, sample dataset in `FR-15` |
| Grandparents **away from the draught** | `FR-04`, `HC-04` (`requiresWarmSeating`), zone model `WARM`/`NEUTRAL`/`DRAFT_PRONE` |
| **Leave space for wheelchairs** | `FR-05`, `HC-03` |
| Keep **those two uncles at separate tables** | `FR-06`, `HC-02` |
| A workable plan **when everyone wants the same warm tables** | `HC-04` (hard warm need) + `SP-03` (soft warm preference), feasibility checks `F3`–`F5`, outcome classification (§4) |
| **Adjust** the plan when a family RSVPs at the last minute | `FR-10`, `FR-16`, `SP-05`, `AC-06`, `AC-07` |
| Suggested services: Amplify, Step Functions, Lambda | `NFR-11`, [ARCHITECTURE.md §11](./ARCHITECTURE.md#11-aws-infrastructure-architecture-infra) |
| Submission: repo, writeup, demo video under 3 minutes | `DR-01`..`DR-03` |

---

## 1. Functional Requirements

| ID | Feature | Requirement | Priority | Status |
| :--- | :--- | :--- | :--- | :--- |
| **FR-01** | **Wedding Event Management** | Authenticated users shall create, read, update and list wedding events (name, event date, venue name, default table capacity, optimizer defaults). **Deleting** an event (with asynchronous cleanup of all its records) is `P1`. Cross-event features (cloning guest lists between Sangeet/Reception etc.) are `P2`. | `P0` (delete `P1`, multi-event features `P2`) | **Completed** for `P0`. Deleting: the API is complete, a screen is missing (`P1`) |
| **FR-02** | **Guest & Family Management** | Users shall create, edit, delete, search and filter guests and families. Each guest stores `firstName`, `lastName`, `rsvpStatus` (`CONFIRMED`/`PENDING`/`DECLINED`), optional `familyId`, `requiresWheelchair`, `requiresWarmSeating`, optional `preferredZone`, `dietaryNotes`, `vipTier`, optional `externalId`. | `P0` | **Completed** |
| **FR-03** | **Dining Table & Venue Management** | Users shall create, edit and delete dining tables with `label`, integer `capacity >= 1`, integer `wheelchairSlots` (`0..capacity`), `zone`, optional `shape` (`ROUND`/`RECTANGLE`/`HEAD`) and optional `positionX`/`positionY`. A simple grid layout is `P0`; a free-form drag-to-position floor-plan editor is `P2`. | `P0` (floor editor `P2`) | **Completed** for `P0` |
| **FR-04** | **Warm / Neutral / Draft-Prone Zones** | Every table has exactly one zone: `WARM`, `NEUTRAL` or `DRAFT_PRONE`. Guests with `requiresWarmSeating = true` (e.g., grandparents) must sit at `WARM` tables (`HC-04`). Other guests may express a soft `preferredZone` (`SP-03`). | `P0` | **Completed** |
| **FR-05** | **Wheelchair-Accessible Seating** | `wheelchairSlots` are accessible positions counted **within** `capacity` (capacity 10 with 2 wheelchair slots = seats 1–2 `WHEELCHAIR` + seats 3–10 `STANDARD`). Confirmed wheelchair users must occupy a `WHEELCHAIR` seat (`HC-03`). Non-wheelchair guests may use an unoccupied wheelchair seat (removable chair) — see `ADR-006`. | `P0` | **Completed** |
| **FR-06** | **Conflicting Guest Restrictions** | Users shall define symmetric `CONFLICT` relationships between two distinct guests of the same event, with optional `notes`. Conflicting guests never share a table (`HC-02`). A guest pair may have at most one relationship (it cannot be both `CONFLICT` and `FRIEND`). | `P0` | **Completed** |
| **FR-07** | **Family & Friend Preferences** | Users shall group guests into families (`familyId`) and define symmetric `FRIEND` relationships with `priority` `1` (`NORMAL`), `2` (`HIGH`) or `3` (`VERY_HIGH`). The optimizer rewards **table-level** co-location of family members (`SP-01`) and friends (`SP-02`). Seating family members in **adjacent seats** within a table is a best-effort ordering rule of Phase 3 seat assignment and is **not** part of the score. | `P0` | **Completed** |
| **FR-08** | **Automatic Seating Optimization** | Users shall trigger an asynchronous optimization job. The system validates input, runs the feasibility pre-check, computes a hard-constraint-valid plan for ~400 guests via AWS Step Functions + Lambda, stages and verifies it, and exposes the job status and outcome classification (§4). No global optimality is claimed. | `P0` | **Completed** |
| **FR-09** | **Visual Seating Dashboard** | React SPA shows every table with occupancy (`assigned / capacity`), zone badge (icon + text), wheelchair seats, guest names grouped by family, conflict/preference indicators, plan score breakdown, unassigned/pending lists and filters (RSVP, family, wheelchair, warm, unassigned). Lock indicators appear once `FR-11` exists. Advanced analytics views are `P2`. | `P0` | **Completed** for `P0` |
| **FR-10** | **Last-Minute RSVP Re-Optimization** | Users shall update RSVP statuses (single guest or a whole family atomically via `FR-16`) and run re-optimization in `INCREMENTAL` mode (default; minimal churn via `SP-05`, honours valid locks) or `FULL` mode. The resulting plan includes a `PlanDiff` summary (`added`, `removed`, `moved`, `reseated`, `unchanged`, `unlockedDueToInvalidity`, `churnRate`). A side-by-side visual diff view is `P1`. | `P0` (visual diff view `P1`) | **Completed** for `P0`. The seating plan can show only the changed tables; a side-by-side view is missing (`P1`) |
| **FR-11** | **Manual Seating Adjustments & Locking** | Users shall move/swap guests between tables/seats and toggle `isLocked` on assignments. The UI previews validity via `packages/validator`; the backend re-validates authoritatively and persists atomically; invalid moves are rejected with `422`. | `P1` | **Completed** (web app tested with the local backend code; the API also on AWS) |
| **FR-12** | **Seating History** | Plan generation, re-optimization, activation, RSVP changes, imports and manual adjustments create immutable `HistoryEntry` records; a history timeline UI lists them. | `P1` | **Completed** |
| **FR-13** | **Assignment Explanations** | Every `SeatAssignment` produced by the optimizer carries structured explanation tags and a short human-readable summary (e.g., *"WARM zone required; seated with 4 of 5 Sharma family members"*). The UI shows them in a popover. | `P1` | **Completed** |
| **FR-14** | **Exports** | **CSV** export of the active plan (table, seat, guest, family, flags), generated client-side from the plan payload, is `P1`. **PDF** / print-ready seating chart (browser print stylesheet) is `P2`. Neither is required by the official brief. | `P1` (CSV) / `P2` (PDF) | CSV **completed**; PDF not started (`P2`) |
| **FR-15** | **Bulk Data Import & Sample Wedding** | Users shall import families, guests, tables and relationships as a JSON document (`POST /import`) with idempotent, create-only semantics keyed by `externalId` (see [ARCHITECTURE.md §5.7](./ARCHITECTURE.md#57-bulk-import-batchwriteitem)). A **"Load sample 400-guest wedding"** action generates a deterministic synthetic dataset and imports it — this is how the 400-guest demonstration is loaded. Browser-side **CSV** parsing into the same JSON format is `P1`. | `P0` (CSV parsing `P1`) | **Completed** for `P0` (JSON and sample wedding). CSV parsing not started (`P1`) |
| **FR-16** | **Atomic Batch RSVP Update** | Users shall update the RSVP status of up to 50 guests (e.g., a whole family confirming at the last minute) in one atomic request (`POST /guests/rsvp`). Either all updates apply or none do. | `P0` | **Completed** |

---

## 2. Hard Constraints (`HC-01`..`HC-07`) and Input Validity Rules

### 2.1 Hard Constraints

A seating plan is **valid if and only if it has zero hard-constraint violations**. Hard constraints are never traded for soft-preference score. Notation: $a(g)$ is guest $g$'s assignment; $n_t$ is the number of guests at table $t$.

| ID | Constraint | Formal specification | Violation code(s) |
| :--- | :--- | :--- | :--- |
| **HC-01** | **Table capacity** | For every table $t$: $n_t \le t.\text{capacity}$. | `CAPACITY_EXCEEDED` |
| **HC-02** | **Conflicts separated** | For every `CONFLICT` $(u, v)$ with both assigned: $a(u).\text{tableId} \ne a(v).\text{tableId}$. | `CONFLICT_SAME_TABLE` |
| **HC-03** | **Wheelchair seating** | For every assigned $g$ with `requiresWheelchair`: $1 \le a(g).\text{seatNumber} \le t.\text{wheelchairSlots}$ (a `WHEELCHAIR` seat). Consequently, wheelchair users at $t$ $\le t.\text{wheelchairSlots}$. Non-wheelchair guests **may** occupy unused wheelchair seats (`ADR-006`). | `WHEELCHAIR_VIOLATION` |
| **HC-04** | **Warm seating** | For every assigned $g$ with `requiresWarmSeating`: $t.\text{zone} = \text{WARM}$. | `WARM_SEATING_VIOLATION` |
| **HC-05** | **Every confirmed guest seated exactly once** | For every `CONFIRMED` $g$: exactly one assignment. | `UNSEATED_CONFIRMED_GUEST`, `DUPLICATE_GUEST_ASSIGNMENT` |
| **HC-06** | **Pending/declined unassigned** | For every `PENDING` or `DECLINED` $g$: zero assignments. | `NON_CONFIRMED_GUEST_SEATED` |
| **HC-07** | **Valid, unique seat slots** | Every assignment references an existing table and guest; $1 \le \text{seatNumber} \le t.\text{capacity}$; `slotType` equals `WHEELCHAIR` iff $\text{seatNumber} \le t.\text{wheelchairSlots}$; no two assignments share `(tableId, seatNumber)`. | `INVALID_SEAT_NUMBER`, `SLOT_TYPE_MISMATCH`, `DUPLICATE_SEAT_SLOT`, `UNKNOWN_REFERENCE` |

**Compound requirement**: a guest with both `requiresWheelchair` and `requiresWarmSeating` must satisfy `HC-03` **and** `HC-04` simultaneously, i.e., occupy a wheelchair seat at a `WARM` table. Feasibility check `F4` verifies this jointly, not just marginally.

### 2.2 Input Validity Rules (`IV-01`..`IV-06`)

Input-validity failures are **invalid input**, not plan violations and not infeasibility. They are rejected at the API boundary (`400`/`422`) and re-checked when an optimization job loads its snapshot (job status `INVALID_INPUT`).

| ID | Rule |
| :--- | :--- |
| **IV-01** | Table `capacity` is an integer `>= 1` and `<= 30`; `wheelchairSlots` is an integer with `0 <= wheelchairSlots <= capacity`. |
| **IV-02** | Relationships connect two **distinct** guests of the same event; at most one relationship per unordered pair; `FRIEND` has `priority ∈ {1,2,3}`; `CONFLICT` has `priority = null`. |
| **IV-03** | All enum fields hold allowed values; required strings have at least one visible character; all strings are length-bounded and valid Unicode. |
| **IV-04** | `familyId`, when set, references an existing family of the same event. |
| **IV-05** | Locked assignments (in re-optimization baselines) reference existing tables, valid seat numbers and `CONFIRMED` guests; otherwise they are **unlocked with a warning**, not rejected (see Edge Cases). |
| **IV-06** | Per-event safety bounds: `<= 1000` guests, `<= 200` tables, `<= 5000` relationships, `<= 500` families. |

---

## 3. Soft Preferences (`SP-01`..`SP-05`) and Scoring

### 3.1 Normalized Score

Each component $s_i \in [0, 1]$. A component is **applicable** only if it has something to measure (e.g., `SP-02` is not applicable when no `FRIEND` links exist; `SP-05` is not applicable without a baseline). With $A$ = applicable components that have weight $w_i > 0$:

$$\text{Score} = 100 \times \frac{\sum_{i \in A} w_i \, s_i}{\sum_{i \in A} w_i}$$

Dividing by the applicable weight sum keeps the score in $[0, 100]$ for **any** weight set and avoids rewarding or penalizing events for having no data in a category. When no component is applicable with positive weight ($A = \emptyset$), the normalized score defaults to `100` (no penalty for missing data). Scores are comparable between plans of the **same event and mode**; they are not comparable across events. The breakdown reports every $s_i$ (or `notApplicable` / `null`).

### 3.2 Default Weights

| ID | Preference | `FULL` weight | `INCREMENTAL` weight |
| :--- | :--- | :--- | :--- |
| **SP-01** | Keep families together | `40` | `30` |
| **SP-02** | Keep friends together | `25` | `20` |
| **SP-03** | Preferred zones | `20` | `10` |
| **SP-04** | Table utilization | `15` | `10` |
| **SP-05** | Preserve existing assignments | `0` | `30` |
| | **Total** | **100** | **100** |

User-supplied weights are integers `0..100`; normalization (§3.1) makes the total irrelevant. A weight-tuning UI is `P2`.

### 3.3 Component Definitions

- **SP-01 Family cohesion.** For each family $f$ with $k_f \ge 2$ confirmed members, let $n_{f,t}$ be its members at table $t$ and $M$ the largest table capacity. $\text{pairs}_f = \sum_t \binom{n_{f,t}}{2}$. $\text{ideal}_f$ = pairs obtained by splitting $k_f$ into $\lceil k_f / M \rceil$ groups as equal as possible. $\text{cohesion}_f = 1$ if $\text{ideal}_f = 0$, else $\min(1, \text{pairs}_f / \text{ideal}_f)$. $s_1 = \sum_f k_f \cdot \text{cohesion}_f \;/\; \sum_f k_f$.
  *Bias control*: per-family normalization prevents large families (whose pair counts grow quadratically) from dominating; weighting by $k_f$ keeps each **person** equally important. The ideal ignores hard-constraint-forced splits, so a plan may score below 1 even when no better plan exists — scores are relative, never proof of optimality. A lone family member at a separate table loses all of their pairs, which naturally penalizes singleton splits.
- **SP-02 Friend links.** $E$ = `FRIEND` edges whose endpoints are both confirmed **and not in the same family** (same-family pairs are already scored by `SP-01`; counting them twice would bias the score). $s_2 = \sum_{e \in E,\ \text{same table}} p_e \;/\; \sum_{e \in E} p_e$ with $p_e \in \{1, 2, 3\}$.
- **SP-03 Preferred zones.** $P$ = confirmed guests with `preferredZone != null` and `requiresWarmSeating = false` (warm-required guests are governed by `HC-04`). $s_3 = |\{g \in P : \text{zone}(g) = g.\text{preferredZone}\}| \;/\; |P|$. When "everyone wants the warm tables", hard warm needs are reserved first (`HC-04`), and remaining warm seats are distributed by this score.
- **SP-04 Table utilization.** $U$ = tables with at least one guest. $s_4 = \frac{1}{|U|} \sum_{t \in U} \min\!\left(1, \frac{n_t / t.\text{capacity}}{\tau}\right)$ with $\tau = 0.6$ (`minComfortableFill`). Unused tables are ignored (venues often have spare tables). This single monotonic metric replaces the previous contradictory "minimize variance + penalize nearly empty tables" definition.
- **SP-05 Stability (incremental only).** $R$ = guests assigned in the baseline plan who are still confirmed. $s_5 = \frac{1}{|R|} \sum_{g \in R} \left(0.85 \cdot [\text{same table}] + 0.15 \cdot [\text{same table and same seat}]\right)$.

---

## 4. Solve Outcome Classification

Every optimization job ends in exactly one terminal status. The system never reports `INFEASIBLE` without proof and never claims optimality.

| Terminal status | Meaning | Evidence required |
| :--- | :--- | :--- |
| `INVALID_INPUT` | Stored data violates `IV-01`..`IV-06`. | List of input errors. |
| `INFEASIBLE` | **Proven**: a sound feasibility check (`F1`–`F8`, [ARCHITECTURE.md §7.1](./ARCHITECTURE.md#71-checkfeasibility--sound-necessary-conditions)) shows no valid plan exists. | The failing check, deficit counts and involved guest IDs (e.g., the conflict clique). |
| `NO_SOLUTION_FOUND` | Search budget exhausted (constructive + bounded repair) **without** proof of infeasibility. A valid plan may or may not exist. | Unplaceable guests and the constraints blocking them; suggestion to add capacity or relax data. |
| `SUCCEEDED` | A valid plan (zero `HC` violations) was staged, verified and saved as `DRAFT`. Heuristic — potentially suboptimal. | Score breakdown, `terminationReason` (`ITERATION_BUDGET`, `PLATEAU`, `SAFETY_TIMEOUT`). |
| `FAILED` | System error (AWS fault, bug, verification failure, data changed during run in a way that invalidates the plan). | `errorCode` + message; no plan becomes active. |

**Decision `OD-09`** (§10): the definitions above are unchanged. `INFEASIBLE` is reserved for the `F1`–`F8` proofs made before the search. A search that ends without a plan is `NO_SOLUTION_FOUND`, even when it examined every option; `diagnostics.searchCompleted` records whether it did.

---

## 5. Non-Functional Requirements

| ID | Category | Requirement | Target / Measurement |
| :--- | :--- | :--- | :--- |
| **NFR-01** | **Performance — 400 guests** | `FULL` optimization of 400 confirmed guests, 45–50 tables, 50+ families, 40+ conflicts, 60+ friend links. | **Targets**: solver compute `<= 5 s` at default budget on the `OptimizeAndStagePlanFunction` Lambda configuration (1 769 MB, arm64); end-to-end job `<= 30 s`. Hard ceiling: solver `safetyTimeoutMs = 60000`. **M4 local measurement** (sample wedding: 400 confirmed, 48 tables, 69 families, 141 relationships; laptop x64, Node `v24.16.0`, 10 seeds): median `290.1 ms`, p95 `321.9 ms`, zero violations. **M5 repeat**: median `382.1 ms`, p95 `404.6 ms`, identical scores (the laptop was slower; the committed M4 code was too). A complete job in one process with the table in memory takes `409.0 ms` (median) / `502.2 ms` (p95). **M6 on AWS** (11 jobs): solver median `501 ms`, p95 `557 ms`; complete job median `1.2 s`, p95 `1.4 s`. **Both targets are met** ([ARCHITECTURE.md §10.5](./ARCHITECTURE.md#105-performance-on-aws-with-400-guests-measured-in-m6)). |
| **NFR-02** | **Performance — incremental** | `INCREMENTAL` re-optimization after 1–20 RSVP changes. | **Target**: solver compute `<= 1.5 s`; ceiling `safetyTimeoutMs = 20000`. **M4 local measurement** (`AC-06` scenario, 9 RSVP changes, 10 seeds): median `29.7 ms`, p95 `40.0 ms`; M5 repeat `32.7` / `73.0 ms`. From the RSVP batch to the new active plan, the local backend needs `79.6 ms` (median) / `106.5 ms` (p95). **M6 on AWS** (12 jobs): solver median `65 ms`, p95 `94 ms`. **Target met** ([ARCHITECTURE.md §10.5](./ARCHITECTURE.md#105-performance-on-aws-with-400-guests-measured-in-m6)). |
| **NFR-03** | **Determinism** | Same canonical input + same `seed` + same budget options + same `optimizerVersion` + same Node.js major version ⇒ identical assignments, scores and explanations, **provided the run terminated by iteration budget or plateau** (not by safety timeout). Input order must not affect output. | Determinism tests ([ARCHITECTURE.md §13](./ARCHITECTURE.md#13-testing--debugging-strategy)), passing for the validator (M3) and the optimizer (M4: repeated run, shuffled input, separate process). The M4 finalization closed one gap: for malformed plans with duplicate entries, the order and the texts of the violations depended on the input order. Plans record `terminationReason`. |
| **NFR-04** | **Module independence** | `domain`, `validator`, `optimizer` import nothing from React, DOM, Vite or any AWS SDK. | ESLint `no-restricted-imports` boundary rules in `eslint.config.js`. Since M5, the same file also keeps test and development code out of deployed code ([ARCHITECTURE.md §2.2](./ARCHITECTURE.md#22-development-only-code)). |
| **NFR-05** | **Security & tenant isolation** | All routes except `GET /health` require a Cognito JWT; every operation verifies `event.ownerId === callerSub`. | Handler tests for `403`; least-privilege IAM. **M5**: `401` without verified claims and `403` for the events of somebody else are tested for every route. **M6**: verified on AWS: missing and changed tokens are refused by API Gateway, and another user gets `403`. |
| **NFR-06** | **Data integrity** | A partially written plan can never become active; concurrent edits never silently overwrite; plans record the data version they were built from. | Staged plan workflow, conditional writes, `version` + `dataVersion` ([ARCHITECTURE.md §5](./ARCHITECTURE.md#5-amazon-dynamodb-single-table-schema)). **M5**: implemented and tested, also with every single database call of these operations failing in turn. **M6**: the repository contract also passes against DynamoDB in AWS, on a temporary table (2026-12-19) ([ARCHITECTURE.md §13.4](./ARCHITECTURE.md#134-dynamodb-verification-in-m6)). |
| **NFR-07** | **Usability & accessibility** | Responsive desktop/tablet dashboard; zone and wheelchair status shown with icon + text (never colour alone); keyboard-operable controls (keyboard seat moves arrive with `FR-11`). | WCAG 2.1 AA contrast. **M7**: icon and text for every state; seats are moved with a form, so the keyboard is enough; every screen fits a width of 390 pixels (tested). No formal WCAG audit. |
| **NFR-08** | **Cost** | Near-zero idle cost. | DynamoDB on-demand, HTTP API, arm64 Lambdas, one GSI. **M6**: a test keeps the template to services that are paid by use. Not free: see [ARCHITECTURE.md §11.6](./ARCHITECTURE.md#116-resources-and-cost). |
| **NFR-09** | **Observability** | Structured JSON logs (`requestId`, `eventId`, `jobId`, `durationMs`, `iterations`, `terminationReason`) in CloudWatch Logs; Step Functions execution history for every job. | Log retention 30 days. **M5**: the JSON logs exist, with IDs but never names or notes (tested). **M6**: verified on AWS: 30 days in all four groups, an execution history for every job, and none of 210 guest, family and note texts in 2 220 log lines. |
| **NFR-10** | **Service-limit safety margins** | Designs stay well inside verified AWS limits (Step Functions payloads, DynamoDB transaction/batch limits, HTTP API timeout). | Limits table in [ARCHITECTURE.md §11.2](./ARCHITECTURE.md#112-verified-aws-service-limits--design-margins). **M5**: the limits of transactions, batches and items are checked in the code; the largest workflow payload of the sample wedding is below 512 bytes. |
| **NFR-11** | **Meaningful AWS use** | Uses the officially suggested services meaningfully: Lambda (compute), Step Functions (multi-step optimization workflow with branching, retries and failure handling), Amplify Hosting (frontend), plus API Gateway, Cognito and DynamoDB. | Deployed via AWS SAM. **M6**: deployed, except Amplify Hosting. **M7**: the web app is on Amplify Hosting, at `https://main.d2q3x1flukypfm.amplifyapp.com`, deployed and verified ([ARCHITECTURE.md §11.7](./ARCHITECTURE.md#117-amplify-hosting-adr-023)). |

---

## 6. Delivery Requirements (Official Submission)

From the official Winter Hacks page (accessed 2026-12-17). Deadline: submission form closes at **midnight IST on Sunday, 20 Dec 2026**.

| ID | Deliverable | Notes |
| :--- | :--- | :--- |
| **DR-01** | Public code **repository** | On GitHub (`OD-06`): [Sumit-412005/shaadi-seating-solver](https://github.com/Sumit-412005/shaadi-seating-solver), under the [MIT License](./LICENSE). Audited and published on 2026-12-19. |
| **DR-02** | Project **writeup** | Explains problem, approach, AWS architecture, limitations (heuristic, no optimality claim), and the AI coding tools used. Written: [SUBMISSION_WRITEUP.md](./SUBMISSION_WRITEUP.md). |
| **DR-03** | **Demo video under 3 minutes** | There is no live demo; the video is what judges see. Must show the 400-guest plan, warm/wheelchair/conflict handling, a last-minute family RSVP re-optimization, and the use of AWS. On YouTube, public or unlisted. Script: [DEMO_SCRIPT.md](./DEMO_SCRIPT.md); the recording is open. |

Judging criteria (official): Idea and impact; Built on AWS; Design and usability; Execution; Demo video. Using AWS services or an AWS open-source project is mandatory for prize eligibility; deploying to the AWS cloud is not strictly mandatory but supports the "Built on AWS" criterion.

---

## 7. Acceptance Criteria

### 7.1 Essential MVP (`P0`)

1. **AC-01 Zero hard violations**: every plan that reaches `DRAFT`, `ACTIVE` or is returned to the UI passes `validatePlan()` with `violations: []`.
2. **AC-02 Proven infeasibility**: each case returns job status `INFEASIBLE` with the named check and exact deficit, without running the search:
   - 12 confirmed wheelchair users, 8 wheelchair seats in total → `F2`, `deficit: 4`.
   - 25 confirmed warm-required guests, 20 seats at `WARM` tables → `F3`, `deficit: 5`.
   - 3 guests needing wheelchair **and** warm seating, 10 wheelchair seats in total but only 2 at `WARM` tables → `F4`, `deficit: 1` (even though `F2` passes).
   - 405 confirmed guests, 400 seats → `F1`, `deficit: 5`.
3. **AC-03 No false infeasibility**: when the pre-check passes but the search fails, the status is `NO_SOLUTION_FOUND` (never `INFEASIBLE`), with unplaceable guest IDs.
4. **AC-04 400-guest scale**: the deterministic sample wedding (400 confirmed guests incl. wheelchair+warm overlap guests, conflict clusters, multi-generational families, friend groups, warm-table demand above supply) yields `SUCCEEDED` with zero violations. Runtime is **recorded**, compared with `NFR-01` targets, and logged in `DEVELOPMENT_LOG.md`.
5. **AC-05 Determinism**: two runs with identical input and seed produce deep-equal output; shuffling input array order produces the same output.
6. **AC-06 RSVP churn**: on the sample wedding with an active plan, changing 5 guests `CONFIRMED → DECLINED` and confirming a 4-member family (`PENDING → CONFIRMED`) in `INCREMENTAL` mode keeps `>= 90%` of *unaffected* guests (confirmed in both plans, no data or relationship changes) at their baseline table, and leaves every still-valid locked assignment unchanged.
7. **AC-07 Atomic family RSVP**: a batch RSVP update of a family where one guest's `version` is stale is rejected with `409` and no guest is changed.
8. **AC-08 Plan integrity**: a plan in `STAGING` or `ABANDONED` status cannot be activated (`409 PLAN_NOT_ACTIVATABLE`); a failure injected mid-staging leaves `event.activePlanId` unchanged.
9. **AC-09 Stale plans**: a plan built from `dataVersion = n` is marked stale once guests/tables/relationships change; activation re-validates against current data and is rejected with `422` if any hard constraint is now violated.
10. **AC-10 Import idempotency**: re-submitting the same import creates no duplicate entities; a partially failed import reports failed rows, and re-running it writes only the missing rows.
11. **AC-11 Small workflow payloads**: no Step Functions state input/output contains guest or assignment arrays (test asserts every task output `< 8 KB`).
12. **AC-12 Dashboard**: the dashboard renders the 400-guest active plan showing occupancy, zone badges (icon + text), wheelchair seats, families, pending/unassigned guests and score breakdown.

### 7.2 Important Enhancements (`P1`)

1. **AC-13 Manual adjustment atomicity**: a move/swap creating any hard violation returns `422` with violation details and leaves DynamoDB unchanged; a valid swap updates both assignments, increments the plan `version` and writes a `HistoryEntry` in one transaction; a stale `planVersion` returns `409`.
2. **AC-14 Explanations**: every optimizer-produced assignment has `>= 1` explanation tag and a summary string.
3. **AC-15 History**: each generation, activation, RSVP change, import and manual adjustment produces exactly one `HistoryEntry`.
4. **AC-16 CSV export**: the export contains exactly one row per assignment of the active plan, with correct table label and seat number.

### 7.3 Verification Status — Optimizer Level (M4)

These results come from the pure `packages/optimizer` package: its tests, and `npm run bench:optimizer` run locally. They do not change the criteria above. The last column shows what was open at the end of M4. It was covered later: the backend in §7.4, AWS in §7.5 and the web app in §7.6. Measurements are in [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md).

| AC | Optimizer-level result (M4) | Open at the end of M4 |
| :--- | :--- | :--- |
| **AC-01** | Every `SUCCEEDED` result passes a `validatePlan` postcondition. `fast-check` properties on random valid instances (with locks) and all benchmark runs report zero violations. | `DRAFT`/`ACTIVE` plan checks (M5). |
| **AC-02** | All four cases return `INFEASIBLE` before any search, with the named check and exact deficit (`F2` 4, `F3` 5, `F4` 1, `F1` 5). | Job status (M5/M6). |
| **AC-03** | When the search fails, the result is `NO_SOLUTION_FOUND` with the unplaceable guest IDs, never `INFEASIBLE`, and `diagnostics.searchCompleted` says whether the search was exhaustive (`OD-09`). A brute-force property test (400 random tiny instances per run) checks both directions: every feasible instance returns `SUCCEEDED`, and every `INFEASIBLE`/`NO_SOLUTION_FOUND` instance really has no valid plan. A second property test (150 runs) checks that feasible but difficult instances are never reported as infeasible. | Job status (M5/M6). |
| **AC-04** | Sample wedding: `SUCCEEDED` with zero violations for all 10 benchmark seeds. Runtime is recorded and compared with `NFR-01` (local only). | Lambda runtime (M6). |
| **AC-05** | Deep-equal output for a repeated run, for fully shuffled input arrays and for a separate Node.js process. | — |
| **AC-06** | Over 10 seeds, `99.49`–`100%` of the 395 unaffected guests stayed at their baseline table, and all 7 still-valid locks were unchanged (`PlanDiff` `+4 / −5`). | Batch RSVP API (M5), UI (M7). |
| **AC-14** (`P1`) | **Met at optimizer level.** Every assignment carries at least one valid tag and a non-empty summary (`explanationSummary`): in all 23 benchmark runs (`FULL` and `INCREMENTAL`), and in the end-to-end and property tests, which compare tags and texts with an independent oracle. Guests with no specific reason get the generic `GENERAL_PLACEMENT` tag and its text (`OD-10`). | Storing the summary (M5); explanations UI (`FR-13`, M7). |

### 7.4 Verification Status — Backend Level (M5)

These results come from the tests of `packages/persistence` and `packages/backend`, which run the HTTP API and the workflow tasks in one process on the in-memory table. The repository tests and the complete planner workflow also run on the DynamoDB adapter with the real AWS SDK client, but its endpoint is a test double. The results on AWS are in §7.5. The last column shows what was open at the end of M5; the web app has covered it since (§7.6).

| AC | Backend-level result (M5) | Open at the end of M5 |
| :--- | :--- | :--- |
| **AC-01** | **Met.** Every plan is validated again after it was stored and before it becomes `DRAFT`, and again on activation and adjustment. Random sequences of requests never lead to an invalid new, activated, moved or swapped plan. | — |
| **AC-02** | **Met.** All four cases end as job status `INFEASIBLE` with the named check and deficit. A test proves that the optimizer is never called. | — |
| **AC-03** | **Met.** The job status is `NO_SOLUTION_FOUND`, with the unplaceable guest IDs in `diagnostics`. | — |
| **AC-04** | **Met locally.** The sample wedding is imported, seated (400 of 400) and activated through the API, without a violation. Times are in `NFR-01`. | — |
| **AC-06** | **Met.** On the sample wedding, through the API and with 7 locked seats: at least 90% of the 395 unaffected guests keep their table and all locks keep their seat. In 20 measured rounds without locks it was at least `98.99%`. | UI (M7) |
| **AC-07** | **Met.** One outdated `version` rejects the whole batch with `409`, and nothing is written. | — |
| **AC-08** | **Met.** `STAGING` and `ABANDONED` plans cannot be activated. Errors at every single database call of staging leave `activePlanId` unchanged. | — |
| **AC-09** | **Met.** Plans show `isStale`. Activation answers `422` with the violations if the plan no longer fits. A stale plan that still fits needs `acceptStale: true`, otherwise `409 PLAN_STALE` (`ADR-018`). | — |
| **AC-10** | **Met.** Repeating an import creates nothing twice. After a partial failure (`207`), the same request writes only the missing rows. | — |
| **AC-11** | **Met.** Every task input and output is below 8 KB; on the sample wedding below 512 bytes. | — |
| **AC-13** (`P1`) | **Met.** Violations answer `422` and write nothing; a valid swap changes seats, plan `version` and history in one transaction; an outdated `planVersion` answers `409`. | UI (M7) |
| **AC-14** (`P1`) | **Met for stored plans.** Tags and summary are stored with each seat and compared with the independent oracle after optimization, re-optimization and adjustment. | UI (M7) |
| **AC-15** (`P1`) | **Met.** Each listed operation writes exactly one entry, in the same transaction as the change. | UI (M7) |

`AC-05` has no backend part. `AC-12` and `AC-16` belong to the UI (§7.6).

### 7.5 Verification Status — AWS Level (M6)

Verified on 2026-12-19 against the deployed stack in `ap-south-1`, with `npm run test:dynamodb-aws` (110 tests) and `npm run smoke:aws -- --rounds=10` (58 steps). How both work is in [ARCHITECTURE.md §13.4](./ARCHITECTURE.md#134-dynamodb-verification-in-m6) and [§13.5](./ARCHITECTURE.md#135-deployed-smoke-test).

| AC / NFR | Result on AWS |
| :--- | :--- |
| **AC-01** | **Met.** The stored active plan was read from DynamoDB and validated again on the development computer: no violation. Every plan of the measured rounds reported zero violations. |
| **AC-02** | **Met for `F1`**: a job with 9 guests for 8 seats ends as `INFEASIBLE`, with the deficit. The other three cases ran locally only (§7.4). |
| **AC-03** | Not run on AWS. The task code is the same as in the local tests. |
| **AC-04** | **Met.** 400 of 400 guests seated in 11 of 11 `FULL` jobs, plus four jobs at once. |
| **AC-06** | **Met.** At least 90% of the 395 unaffected guests kept their table, `PlanDiff` `+4 / −5`. Without locked seats; the case with locks ran locally. |
| **AC-08** | **Met for storage**: `STAGING` and `ABANDONED` plans cannot be activated in DynamoDB. An event that is deleted during a job leaves no plan behind. |
| **AC-09** | A stale but valid plan needs `acceptStale: true`, otherwise `409`. The `422` for a plan that no longer fits ran locally only. |
| **AC-10** | The repository contract (resuming an import) passes on DynamoDB. A repeated import through the API ran locally only. |
| **AC-11** | **Met.** At most 247 bytes between two states, from the execution histories. |
| **AC-13** (`P1`) | **Met.** A forbidden move answers `422`, a swap works, an outdated `planVersion` answers `409`. |
| **AC-15** (`P1`) | The history of the small event has exactly one entry for each operation. |
| **NFR-01**, **NFR-02** | **Targets met** (§5). |
| **NFR-05** | **Met.** Missing and changed tokens get `401`, the event of another user `403`. |

### 7.6 Verification Status — Web App Level (M7)

Verified on 2026-12-19. **AWS** means `npm run e2e:web`: the production build in Chrome, with the deployed backend, served from `localhost` and from Amplify Hosting ([ARCHITECTURE.md §13.6](./ARCHITECTURE.md#136-browser-test)). **Local** means the component tests, which run the app against the real backend code in one process. The browser test passes in both places, all 24 steps.

| AC | Result in the web app |
| :--- | :--- |
| **AC-02** | Local: an impossible event is explained with the numbers of the backend (`F1`). |
| **AC-06** | **Met.** AWS, with another scenario than in §7.5: after a family of 4 was confirmed, 399 or 400 of 400 guests kept their table in seven complete runs. |
| **AC-07** | **Met.** Local: after a `409` nothing is saved, the list is loaded again, and the choice stays. |
| **AC-09** | **Met.** AWS: a plan is called outdated after an RSVP change, and not valid. Local: the second confirmation, and no activation of a plan that breaks a rule. |
| **AC-12** | **Met.** AWS: numbers of the overview, guests and tables compared with the API; the drawings show 400 of 400 guests. |
| **AC-13** (`P1`) | **Met.** Local: a forbidden move is refused with `422` and the plan stays; a swap changes exactly both seats and has one history entry. |
| **AC-14** (`P1`) | **Met.** Local: the stored text is shown with the seat. |
| **AC-15** (`P1`) | AWS: plans and changes appear in the history. |
| **AC-16** (`P1`) | **Met.** Local: one line per assigned seat, with table and seat number. |

---

## 8. Edge Cases & Expected Behaviour

| Edge case | Expected behaviour |
| :--- | :--- |
| **Wheelchair + warm guest** | Placed in a wheelchair seat at a `WARM` table; `F4` checks the joint capacity. |
| **Non-wheelchair guest in wheelchair seat** | Allowed only in a seat not needed by a wheelchair user; Phase 3 fills `STANDARD` seats first. A **locked** non-wheelchair guest in a wheelchair seat reduces that table's available wheelchair seats for the optimizer. |
| **Family larger than a table** | Split into $\lceil k/M \rceil$ balanced groups where constraints allow; `SP-01` penalizes singleton splits. |
| **Intra-family conflict** | `HC-02` overrides `SP-01`; the family is split without failure. |
| **Conflict clique too large** | If a found clique of mutually conflicting guests exceeds the number of tables (`F6`), or warm-required clique exceeds `WARM` tables (`F7`), or a wheelchair clique exceeds tables with wheelchair seats (`F8`) → `INFEASIBLE` with the clique's guest IDs. If no clique proof is found but the search fails → `NO_SOLUTION_FOUND`. |
| **Locked seat becomes invalid** | During re-optimization: a locked guest now `PENDING`/`DECLINED` is removed (`HC-06`); a locked assignment now violating `HC-01`..`HC-04`/`HC-07` is unlocked and re-placed. Both appear in `PlanDiff.unlockedDueToInvalidity` with a warning. |
| **Zero confirmed guests** | Valid empty plan with warning `NO_CONFIRMED_GUESTS`. |
| **Confirmed guests but zero tables** | `INFEASIBLE` (`F1`). |
| **RSVP surge above capacity** | `INFEASIBLE` (`F1`) with exact shortfall; the active plan is untouched. |
| **Pending guests could exceed spare capacity** | Not a blocker. Feasibility report warns `PENDING_DEMAND_EXCEEDS_SPARE` (also for spare warm and wheelchair seats) so planners can prepare. Seat reservation for pending guests is `P2` (`OD-02`). |
| **Data changes while a job runs** | The plan records its `inputDataVersion`. Verification re-validates against current data: still valid → `DRAFT` marked stale; invalid → job `FAILED` (`INPUT_CHANGED_DURING_RUN`), plan `ABANDONED`. |
| **Concurrent edits** | Version mismatch → `409 VERSION_CONFLICT`; the client reloads. |
| **Two optimization jobs for one event** | Both may run; each produces its own `DRAFT`. Activation uses conditional writes so only one becomes active at a time. If both were started with `activateOnSuccess`, the second one may stay a `DRAFT`; its job is still `SUCCEEDED`, and `diagnostics.activation` gives the reason. |
| **Table deleted or shrunk under an active plan** | `DELETE` of a table used by the active plan is rejected `409` unless `force=true`; the active plan then shows as invalid via `/validate` and must be re-optimized. |
| **Guests decline after the plan was made** | Until the next optimization, the plan still has their seats. It is shown as outdated and not valid (`HC-06`). These guests do not count as seated. |
| **Stale plan that is still valid** | Not activated silently: `409 PLAN_STALE`, unless the request has `acceptStale: true`. |
| **Adjusting a plan that became invalid** (`P1`) | Moves and swaps must lead to a plan without violations, otherwise `422`. Seats can still be locked, so that planners can do that before re-optimizing. |
| **Moving onto a locked seat** (`P1`) | Rejected `409 SEAT_LOCKED` unless the user unlocks first. |
| **Only locked seats prevent a plan** (`P1`) | The result is `INFEASIBLE` or `NO_SOLUTION_FOUND` for these locks. The app says that the numbers leave out the locked seats, and that unlocking may help. |
| **A result from before the last change** | A job without a plan and a feasibility check belong to one data version. The app does not show their numbers and reasons as current after the next change. |
| **The answer to a change gets lost** | The app says that the result is not certain and loads the data again. It never calls a stored change "not saved". |
| **Names without a visible character** | Refused with `422`, for example only spaces, zero-width or control characters. If such a name is stored already, a job ends as `INVALID_INPUT`, and its report has the ID of the record. |

---

## 9. Feature Prioritization

| Tier | Features |
| :--- | :--- |
| **Essential MVP (`P0`)** | Event CRUD (no delete); guest & family management; table & zone management (grid layout); conflict & friend relationships; input validation; feasibility pre-check with outcome classification; constraint validation `HC-01`..`HC-07`; scoring `SP-01`..`SP-05`; optimizer (constructive + repair + simulated annealing with relocate, swap and family-block moves; seat assignment); JSON import + deterministic 400-guest sample wedding; atomic batch RSVP updates; `INCREMENTAL`/`FULL` re-optimization with `PlanDiff` summary; plan activation; visual seating dashboard; AWS integration (Amplify, API Gateway, Cognito, Lambda, Step Functions, DynamoDB via SAM); delivery requirements `DR-01`..`DR-03`. |
| **Important Enhancements (`P1`)** | Manual move/swap & seat locking (`FR-11`); assignment explanations UI (`FR-13`); seating history (`FR-12`); CSV export (`FR-14`); CSV import parsing (`FR-15`); visual plan-diff view (`FR-10`); event deletion with cleanup (`FR-01`). |
| **Optional Stretch (`P2`)** | Free-form floor-plan editor; advanced analytics; additional optimization operators (3-way rotation, ejection chains); weight-tuning UI; multi-event enhancements (guest-list cloning); PDF export; plus-one modelling (`OD-03`); pending-seat reservations (`OD-02`); abandoned-plan garbage collection. |

### 9.1 Priority Changes Made in Task 2 (2026-12-18)

| Item | Before | After | Reason |
| :--- | :--- | :--- | :--- |
| Manual adjustments (`FR-11`) | `P0` in FR table, MVP in tier table | `P1` | Not in the official brief; resolves FR/tier contradiction. |
| Seat locking (`isLocked`) | `P0` (FR-11) vs enhancement (tier table) | `P1` (with `FR-11`); the data model and re-optimizer honour locks from MVP | Resolves contradiction; locks are only created by manual adjustment. |
| Incremental re-opt + `PlanDiff` summary (`FR-10`) | `P0` vs enhancement | `P0` (visual diff view `P1`) | Directly implements the official "adjust when a family RSVPs late". |
| 3-way rotation move | Core SA operator vs stretch | `P2` stretch operator | Relocate + swap + family-block moves suffice for MVP. |
| Explanations / History | Combined `FR-12` (`P1`) | Split into `FR-13` / `FR-12`, both `P1` | Clarity. |
| Bulk import | `P0` inside FR-02 / enhancement in tier table | `FR-15`: JSON import `P0`, CSV parsing `P1` | The 400-guest demo needs a data-loading path. |
| Exports | Missing | `FR-14`: CSV `P1`, PDF `P2` | Gap filled; not officially required. |
| Event deletion | `P0` | `P1` | Requires asynchronous multi-partition cleanup; not needed for the demo. |
| Batch RSVP | Mentioned, unspecified | `FR-16` `P0` | "A family RSVPs at the last minute" is a multi-guest atomic change. |

No requirement was deleted; every previously listed capability is kept in a tier.

---

## 10. Open Decisions

| ID | Decision | Current default / recommendation | Owner |
| :--- | :--- | :--- | :--- |
| **OD-01** | Default optimizer budgets (`restarts`, `iterationsPerRestart`, incremental iterations). | **Calibrated locally in M4.** Budgets kept: `FULL` 3 × 150 000 iterations, `INCREMENTAL` 40 000, plateau 25 000, `maxRepairSteps` 2 000. The median runtime is far inside `NFR-01`/`NFR-02` (`290 ms` / `30 ms`). Annealing schedule (initial acceptance / `Tmin`÷`T0`): `FULL` `0.1` / `0.01`, `INCREMENTAL` `1e-6` / `0.001` (see [ARCHITECTURE.md §8.4](./ARCHITECTURE.md#84-phase-2--simulated-annealing-over-the-feasible-space)). **Re-checked on Lambda in M6**: `501 ms` / `65 ms`, budgets kept. | M4, M6 (resolved) |
| **OD-02** | Reserve seats for `PENDING` guests? | Deferred (`P2`). MVP shows spare-capacity warnings only. | Product |
| **OD-03** | Plus-one modelling. | Deferred (`P2`): add `plusOneOfGuestId`. MVP: plus-ones are ordinary guests in the host's family or linked by `FRIEND` priority 3. | Product |
| **OD-04** | Use of `vipTier` (`HEAD_TABLE`). | Stored metadata only in MVP; head-table placement via manual locks (`P1`). | Product |
| **OD-05** | AWS region. | **Resolved 2026-12-18: `ap-south-1`** (Mumbai). The scripts refuse any other region. | User (resolved) |
| **OD-06** | Hosted Git remote (GitHub/GitLab/Bitbucket/CodeCommit) for the public repo. | Required for `DR-01`. **Resolved 2026-12-19**: GitHub. Amplify Hosting does not need it (`ADR-023`). | User |
| **OD-07** | Deploy to AWS before the deadline vs. local demo. | Recommend deploying the SAM stack + Amplify (supports "Built on AWS"); fallback: local Vite + deployed backend. **Resolved 2026-12-19**: the backend and the web app are both deployed. | User |
| **OD-08** | Exact deadline interpretation ("midnight IST" on 20 Dec). | **Resolved 2026-12-19**: the end of Sunday, 20 Dec 2026, IST, according to the official event page. | User |
| **OD-09** | Should an exhaustive search that finds no plan be reported as `INFEASIBLE`? (Raised in M4.) The optimizer's bounded backtracking sometimes explores the whole search space without finding a plan (`diagnostics.searchCompleted = true`), which proves that no plan exists under the valid locks. | **Resolved 2026-12-18: no, the contract stays as it is.** `INFEASIBLE` is reserved for infeasibility established by `F1`–`F8` before the search. Search exhaustion returns `NO_SOLUTION_FOUND`, and `diagnostics.searchCompleted` says whether the bounded search was exhaustive. §4, `AC-03` and the result API are unchanged. See `ADR-013`. | Product (resolved) |
| **OD-10** | Explanation coverage for `AC-14` (`P1`). (Raised in M4.) A guest with no lock, no seating need, no family or friend at the table, no matching zone preference and no preserved table got no tag, because `EXPLANATION_TAG` had no generic value. | **Resolved 2026-12-18: one generic tag.** `EXPLANATION_TAG` gains `GENERAL_PLACEMENT`. The optimizer uses it only when no specific tag applies, and its text claims no reason. `SeatAssignment` is unchanged, and `[]` stays valid for existing data. See `ADR-014`. The decision covers tags only; the summary string that `AC-14` also requires was added in the M4 finalization (`ADR-015`). | Product (resolved) |
