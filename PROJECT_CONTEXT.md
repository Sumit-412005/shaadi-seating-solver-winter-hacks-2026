# Shaadi Seating Solver — Project Context

> **Authoritative Documentation Set**
> This repository maintains four authoritative documents in the project root. Every contributor and AI coding agent must treat them as the single source of truth:
> - [PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) — Overview, official brief, users, workflows, stack, status, setup and documentation protocol (this file)
> - [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) — Requirements, priorities, constraints, scoring, outcome classification, acceptance criteria, edge cases, open decisions
> - [ARCHITECTURE.md](./ARCHITECTURE.md) — Modules, folder structure, models, DynamoDB design, APIs, algorithms, AWS architecture, testing & debugging strategy, ADRs, milestones
> - [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md) — Chronological engineering log of verified work, commands, tests and next steps
>
> **Last reviewed**: 2026-12-19 (M8 in progress — repository published under the MIT License; video and form open; the web app is online and verified since M7).

---

## Official Winter Hacks Problem Statement

- **Event**: **Winter Hacks** — event 03 of the *Bharat Builds Tour*, organised by **WeMakeDevs** in collaboration with **AWS Builder Center**. Online, 17–20 Dec 2026; teams of 1–4.
- **Official source**: [https://www.wemakedevs.org/aws/winter](https://www.wemakedevs.org/aws/winter) (accessed 2026-12-17). The [Rules page](https://www.wemakedevs.org/aws/winter/rules) was reviewed on 2026-12-19.

### The "Shaadi Seating Solver" Idea (official wording)
> "Seat 400 guests at a winter wedding. Give grandparents a spot away from the draught, leave space for wheelchairs, and keep those two uncles at separate tables."
>
> **The hard part:** "Finding a workable seating plan when everyone wants the same warm tables, then adjusting it when a family RSVPs at the last minute."

**Suggested AWS services**: AWS Amplify, AWS Step Functions, AWS Lambda.

### Official Submission & Judging Facts
- **Deliverables**: a code repository, a writeup and a **demo video under three minutes**. There is no live demo — judges see the video.
- **Deadline**: the submission form closes at **midnight IST on Sunday, 20 Dec 2026**.
- **Video**: on YouTube, public or unlisted, and it has to show the use of AWS. **Write-up**: the problem, the build, where AWS fits, and the AI coding tools used. **Work**: started after the opening on 2026-12-17, 8 AM IST; the Git history has to match.
- **Judging criteria**: Idea and impact; Built on AWS; Design and usability; Execution; Demo video.
- **AWS usage**: using AWS services or an AWS open-source project is mandatory to be eligible for a prize. Deploying to the AWS cloud is not strictly required, but this project is deployed (see `OD-07` in [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md#10-open-decisions)).

### Official Brief vs. Project Design Decisions
The official brief defines the problem in one paragraph. The following are **our modelling decisions**, not organizer requirements: interpreting "away from the draught" as a `requiresWarmSeating` flag plus `WARM`/`NEUTRAL`/`DRAFT_PRONE` table zones; wheelchair seats counted within table capacity; RSVP states (`CONFIRMED`/`PENDING`/`DECLINED`); soft preferences (family, friends, preferred zone, table utilization, stability); the specific optimization algorithm; and all extensions — JSON/CSV import, manual adjustments and locking, assignment explanations, history, exports, multi-event features. The traceability from each official sentence to our requirements is in [PROJECT_REQUIREMENTS.md §0.1](./PROJECT_REQUIREMENTS.md#01-official-winter-hacks-brief--requirement-traceability).

---

## 1. Project Overview

**Shaadi Seating Solver** is a wedding seating optimization web application for large South Asian weddings: about **400 guests** across ~40–55 tables.

It addresses the combinatorial seating problem that spreadsheets and manual tools handle poorly:
- Grandparents and other guests who need warmth must sit at **`WARM`** tables, away from doors and draughts — while many other guests *prefer* the same warm tables.
- **Wheelchair users** need wheelchair-accessible seats, which are counted within table capacity.
- **Conflicting guests** ("those two uncles") must sit at different tables.
- **Families** and **friend groups** want to sit together.
- **Last-minute RSVPs** — typically a whole family confirming late — must be absorbed **without reshuffling the whole room**.

The solution combines a deterministic, framework-free JavaScript validation and optimization engine with a React dashboard and a serverless AWS backend in which an AWS Step Functions workflow orchestrates validation, optimization, verification and plan activation on AWS Lambda.

The optimizer is a **heuristic**: it guarantees that every returned plan satisfies all hard constraints, proves infeasibility only when a sound check demonstrates it, reports "no solution found" honestly when its search budget runs out, and never claims a globally optimal plan.

---

## 2. Target Users & Personas

| Persona | Responsibilities | Pain points | Needs |
| :--- | :--- | :--- | :--- |
| **Wedding planner / coordinator** | Imports guest lists, configures tables, runs optimization, handles late RSVPs. | Rebuilding charts after late RSVPs; accidentally seating conflicting guests or exceeding warm/wheelchair capacity. | Fast valid plans, clear infeasibility explanations, minimal-churn re-optimization. |
| **Host / family lead** | Defines families, conflicts and friend groups; approves the final plan. | Family politics; keeping elders comfortable. | Clear visual dashboard; (P1) explanations of why each guest sits where. |
| **Venue floor manager** | Sets up tables, wheelchair spaces and zones. | Last-minute seat mismatches. | Accurate table-by-table roster with wheelchair seats and zones; (P1) CSV export. |

---

## 3. Features by Priority

Priorities are defined in [PROJECT_REQUIREMENTS.md §9](./PROJECT_REQUIREMENTS.md#9-feature-prioritization).

**Essential MVP (`P0`)**
1. Wedding event management (create, edit, list).
2. Guest and family management, including RSVP status, wheelchair and warm-seating needs and preferred zones.
3. Table and venue management with `WARM` / `NEUTRAL` / `DRAFT_PRONE` zones and wheelchair seats.
4. Conflict and friend relationships.
5. Constraint validation (`HC-01`..`HC-07`) and feasibility pre-check with honest outcome classification (`INVALID_INPUT`, `INFEASIBLE`, `NO_SOLUTION_FOUND`, `SUCCEEDED`, `FAILED`).
6. Automatic seating optimization via Step Functions + Lambda.
7. JSON import and a deterministic **400-guest sample wedding** for the demonstration.
8. Atomic batch RSVP updates (a whole family confirms at once) and incremental minimal-churn re-optimization with a `PlanDiff` summary.
9. Plan activation with completeness and staleness checks.
10. Visual seating dashboard.
11. Meaningful AWS integration: Amplify Hosting, API Gateway, Cognito, Lambda, Step Functions, DynamoDB, CloudWatch, deployed with AWS SAM.

**Important Enhancements (`P1`)**: manual move/swap and seat locking; assignment explanations; seating history; CSV export; CSV import parsing; visual plan-diff view; event deletion.

**Optional Stretch (`P2`)**: free-form floor-plan editor; advanced analytics; extra optimization operators (3-way rotation); weight-tuning UI; multi-event enhancements; PDF export; plus-one modelling; pending-seat reservations.

---

## 4. Core User Workflows

1. **Setup**: create an event; define tables (capacity, wheelchair seats, zone) or import them.
2. **Guests & relationships**: add guests and families, or click **"Load sample 400-guest wedding"** / import JSON; mark wheelchair and warm-seating needs; record conflicts and friend links.
3. **Optimize**: run the feasibility pre-check (instant), then start optimization (`POST /api/v1/events/{eventId}/optimize`). The Step Functions workflow validates input, checks feasibility, optimizes, stages and verifies the plan. The UI polls the job and shows the plan with its score breakdown — or a clear `INFEASIBLE` / `NO_SOLUTION_FOUND` explanation.
4. **Review & activate**: inspect the dashboard and activate the plan.
5. **Late RSVP**: a family confirms at the last minute → one atomic batch RSVP update → the active plan is flagged out of date → `INCREMENTAL` re-optimization (`POST /api/v1/events/{eventId}/reoptimize`) seats the family while keeping other guests where they were → review the `PlanDiff` summary and activate.
6. **(P1) Adjust & audit**: manual moves/swaps with live validation, seat locks, explanations, history, CSV export.

---

## 5. Technology Stack & Architectural Principles

| Layer | Choice | Notes |
| :--- | :--- | :--- |
| **Language** | JavaScript (ES Modules) + JSDoc | No TypeScript (`ADR-001`). |
| **Frontend** | React 19, Vite 8, Tailwind CSS 4, React Router 8 | For **AWS Amplify Hosting**, uploaded without Git (`ADR-023`). Uses `aws-amplify/auth` for Cognito sign-in only; never imports `@aws-sdk/*` directly. |
| **Backend compute** | AWS Lambda, **Node.js 24.x** (`nodejs24.x`, verified supported), arm64, bundled with esbuild | One HTTP router function, five workflow task functions and one cleanup function. |
| **API** | Amazon API Gateway HTTP API + Cognito JWT authorizer | 30 s integration limit → nothing heavy runs synchronously. |
| **Orchestration** | AWS Step Functions (Standard) | Validate → feasibility branch → optimize & stage → verify → finalize, with retries and failure handling. |
| **Database** | Amazon DynamoDB, single table, one GSI, on-demand, PITR | AWS SDK for JavaScript v3. |
| **Auth** | Amazon Cognito User Pool | |
| **Observability** | Amazon CloudWatch Logs, Step Functions execution history | |
| **IaC** | AWS SAM (`infra/template.yaml` + ASL definition); CloudFormation for the deployment identity (`infra/bootstrap/deployer.yaml`) | Region `ap-south-1`, stack `shaadi-seating-solver-dev`. |
| **Quality tooling** | ESLint flat config (`eslint.config.js`), Vitest (`vitest.config.js`), `fast-check`, `aws-sdk-client-mock`, React Testing Library with jsdom, Playwright with the installed Chrome | ESLint enforces the module boundaries, keeps development code out of deployed code ([ARCHITECTURE.md §2.2](./ARCHITECTURE.md#22-development-only-code)), and rejects `fast-check` assertions that are not awaited. The DynamoDB adapter is also tested against the real service, with `npm run test:dynamodb-aws` ([ARCHITECTURE.md §13.4](./ARCHITECTURE.md#134-dynamodb-verification-in-m6)). |

### Architectural Principles
- **Seven modules** with enforced boundaries: `packages/domain`, `packages/validator`, `packages/optimizer`, `packages/persistence`, `packages/backend`, `apps/web`, `infra/`.
- **Framework- and cloud-free core**: `domain`, `validator` and `optimizer` have no React, DOM or AWS dependencies and are deterministic under iteration budgets.
- **Hard constraints are inviolable**: soft preferences never override `HC-01`..`HC-07`; plans are validated by the optimizer, re-verified after staging, and re-validated on activation.
- **Small workflow payloads**: Step Functions carries IDs and outcome codes only; data lives in DynamoDB.
- **Honest outcomes**: proven infeasibility, invalid input, search-budget exhaustion and valid-but-heuristic results are always distinguished. A search that finds no plan is reported as `NO_SOLUTION_FOUND`, never as `INFEASIBLE` (`OD-09`), and a seat explanation never invents a reason (`OD-10`).

---

## 6. Current Project Status

| Aspect | Status |
| :--- | :--- |
| **Current milestone** | **M7 — Frontend: completed** (2026-12-19). The web app is complete for `P0`, online at `https://main.d2q3x1flukypfm.amplifyapp.com`, and verified there in Chrome with the deployed backend. **M8 — Submission: in progress.** Security audit, [README.md](./README.md), [SUBMISSION_WRITEUP.md](./SUBMISSION_WRITEUP.md), [DEMO_SCRIPT.md](./DEMO_SCRIPT.md), screenshots, the [MIT License](./LICENSE) and the public repository are done. **The audited version is live** since 2026-12-20: the released code is commit `a628ff6`, with the correction of the feasibility check `F5` and the 18 corrections of the release audit. Later commits change only documents. Still open: the video and the form. |
| **Next step** | 1. The project owner records the video with the existing demo event ([DEMO_SCRIPT.md](./DEMO_SCRIPT.md)) and uploads it to YouTube (`DR-03`). 2. The project owner submits the form before midnight IST on 20 Dec 2026. Deleting events on the screen comes after the submission, if at all. |
| **Repository** | Public on GitHub: [Sumit-412005/shaadi-seating-solver](https://github.com/Sumit-412005/shaadi-seating-solver). Branch `main`, one commit for each milestone since 2026-12-18. On 2026-12-19, before the first publication, a local folder path was removed from the older versions of `DEVELOPMENT_LOG.md`, and the private email address of the author was replaced by a GitHub noreply address. Author names, dates, order and messages are the same, but the commit IDs changed, so IDs in older log entries do not exist any more. |
| **Application source code** | `packages/domain` (M2), `packages/validator` (M3: `F1`–`F8` feasibility, `HC-01`..`HC-07` registry, `SP-01`..`SP-05` scoring + normalization, lock audit, `validatePlan`, `validateAdjustment`) and `packages/optimizer` (M4: `optimizeSeating`, `reoptimizeSeating` — seeded PRNG, constructive + repair + bounded backtracking, simulated annealing with relocate/swap/family-block moves and incremental scoring, multi-start, seat assignment, explanations (at least one tag and a one-sentence summary for every guest), `PlanDiff`, `INCREMENTAL` re-optimization) implemented. M5 added `packages/persistence` (repositories for all entities on one table port, with a DynamoDB adapter and an in-memory table, transactions, batch writer) and `packages/backend` (HTTP API, services, validation, optimization workflow tasks, event cleanup, local development server). M6 added `packages/backend/src/aws` (Lambda entry points and the ports for Step Functions and Lambda) and `infra/`. M7 added `apps/web`: sign-in, events, overview, guests, tables, seating plan, optimization with results and explanations, late RSVPs, history ([ARCHITECTURE.md §16](./ARCHITECTURE.md#16-web-app-appsweb)). `e2e/` is an unused placeholder; the browser test is `infra/scripts/e2e-web.js`. |
| **Dependencies installed** | Root `devDependencies`: `eslint` `^10`, `@eslint/js`, `globals`, `vitest` `^5`, `fast-check` `^5`, `aws-sdk-client-mock` `^4`; for `infra/` since M6: `esbuild`, `jsonata`, `yaml` and five AWS clients for the scripts (`client-accessanalyzer`, `client-cloudformation`, `client-cloudwatch-logs`, `client-cognito-identity-provider`, `client-sts`); since M7 also `client-amplify`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@testing-library/*`, `jsdom`, `playwright` and `eslint-plugin-react-hooks`. Runtime dependencies: `apps/web` (`react`, `react-dom`, `react-router`, `aws-amplify`, `lucide-react`, two font packages, since M7), `packages/persistence` (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` `^3`) and `packages/backend` (`@aws-sdk/client-sfn`, `@aws-sdk/client-lambda` `^3`, since M6). The other packages depend only on `@shaadi/*` packages, and `packages/domain` on nothing. |
| **AWS resources / deployment** | Region `ap-south-1`. Stack `shaadi-seating-solver-dev`, status `UPDATE_COMPLETE`, last updated 2026-12-20 (02:29 IST, only the code of the 7 functions), 28 resources: table, user pool with client, HTTP API with the public stage `$default`, 7 functions, state machine, 5 roles, 4 log groups, permissions and settings of the functions. The functions use the runtime `nodejs24.x` with the setting "Auto", so AWS chooses the latest patch version when a function is updated. Stack `aws-sam-cli-managed-default`: bucket for uploads. Stack `shaadi-seating-dev-identity`: the deployment identity and, since M7, the Amplify app `shaadi-seating-dev-web` (branch `main`), online at `https://main.d2q3x1flukypfm.amplifyapp.com`. Its rewrite rule gives every address of the app the page `/index.html` with the status `200`. The app has no Git connection: the files are uploaded from the development computer, and deployment 3 (2026-12-20) is the build of `a628ff6`. **Persistent data** (read on 2026-12-20, all generated or test data): the demo planner `demo-planner@example.com` with four events. (1) "Winter Grand Reception", `evt_01MA78P9JTBDC1VQW94DWT9W02`: **the event for the video**, 48 tables, 400 confirmed guests, all seated by the active plan 1. (2) A second "Winter Grand Reception" with the same guests and tables, but without a plan; do not use it. (3) "Wedding of Ananya and Kabir": 48 tables, 408 confirmed, 16 pending and 16 declined guests, and three plans: plan 1 (`FULL`, 400 guests), and plans 2 and 3 (`INCREMENTAL`, 404 and 408 guests) after two late families; plan 3 is active and valid, the other two are archived. (4) "Accessibility Capacity Stress Test": 8 confirmed guests, two of them with a wheelchair, and one wheelchair seat, so no plan is possible on purpose. The data of the automated tests was deleted. |
| **Tests executed** | `81` files, `1356` tests, all passing, none skipped: `domain` (`9` files, `73` tests), `validator` (`9`, `68`), `optimizer` (`18`, `158`), `persistence` (`8`, `378`), `backend` (`23`, `413`), `infra` (`6`, `126`) and `web` (`8`, `140`). `eslint .` passes with zero errors. The local API smoke test (`npm run smoke:backend`) passes all `27` steps. In the release audit, a temporary script also checked the app in Chrome with a local backend (`48` of `48` checks). `sam validate --lint` and `sam build` succeed. IAM Access Analyzer reports no error and no security warning, apart from one known wrong finding ([ARCHITECTURE.md §11.4](./ARCHITECTURE.md#114-iam-least-privilege)). **On AWS, the released version** (2026-12-20): `24` of `24` read-only checks of the live site with a temporary script (API, sign-in, seven pages of two events, feasibility check); these are not the steps of `e2e:web`. The end-to-end tests that write data or start optimizations were **not** repeated with this version. **On AWS, all from before the release audit**: `npm run test:dynamodb-aws` passes (`110` tests), and `npm run smoke:aws -- --rounds=10` passes all `58` steps (M6); `npm run smoke:aws` passed again in M7 (`37` steps). **Browser with AWS**, also from before the audit: `npm run e2e:web -- --url=http://localhost:5173` passes all `24` steps. The same test passes on the hosted site (`npm run e2e:web`, `24` steps). |
| **Measured performance (local)** | 400-guest sample wedding on a laptop (Node `v24.16.0`, Intel i5-1340P). Runs after the release audit, 2026-12-19. **Solver** (`npm run bench:optimizer`, 10 seeds): `FULL` median `281.9 ms` / p95 `318.7 ms` (`NFR-01` target `<= 5 s`); `INCREMENTAL` median `29.0 ms` / p95 `40.6 ms` (`NFR-02` target `<= 1.5 s`); scores identical to M4, zero violations. **Backend** (`npm run measure:backend`, 20 rounds, table in memory): complete `FULL` job median `291.1 ms`, `INCREMENTAL` job `49.3 ms`, from a 9-guest RSVP batch to the new active plan `63.2 ms`, every other API request below `20 ms`. These times include no network, DynamoDB, Lambda or Step Functions. Details in [ARCHITECTURE.md §10.4](./ARCHITECTURE.md#104-backend-performance-with-400-guests-measured-in-m5-local) and [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md). |
| **Measured performance (AWS)** | 400-guest sample wedding in `ap-south-1`, 2026-12-19, before the release audit, which did not change the optimizer. **Solver** on Lambda: `FULL` median `501 ms` / p95 `557 ms`, `INCREMENTAL` `65` / `94 ms`. **Complete job**, from the request to the stored result: `FULL` `1.2 s` / `1.4 s` (target `<= 30 s`), `INCREMENTAL` `0.8 s` / `1.1 s`. **API**, seen from the development computer over the internet: medians from `68` to `425 ms`. Details in [ARCHITECTURE.md §10.5](./ARCHITECTURE.md#105-performance-on-aws-with-400-guests-measured-in-m6). |

---

## 7. Setup Instructions (M2+)

### Prerequisites
- Node.js `>= 24` and npm `>= 10`
- Git
- AWS CLI v2 and AWS SAM CLI, only for AWS. If a terminal does not find `aws` or `sam` after the installation, open a new one.

### Workspace Commands
```powershell
npm install                          # install workspace devDependencies
npm test                             # run Vitest unit + property tests across configured workspace projects
npm run test:domain                  # run packages/domain tests only
npm run test:validator               # run packages/validator tests only
npm run test:optimizer               # run packages/optimizer tests only
npm run test:persistence             # run packages/persistence tests only
npm run test:backend                 # run packages/backend tests only
npm run test:infra                   # run infra tests only (template, IAM, state machine, bundles)
npm run test:web                     # run apps/web tests only (the real app on the real backend code, in one process)
npm run test:dynamodb-local          # repository contract on DynamoDB Local (optional, not part of the plan, see below)
npm run dev:backend                  # local backend without data
npm run dev:backend -- --sample      # local backend with the 400-guest sample wedding and an active plan
npm run smoke:backend                # start the local backend and check the main workflows over HTTP
npm run measure:validator            # measure 400-guest validator/scorer timings
npm run measure:backend              # measure 400-guest backend timings (API, jobs, plan persistence)
npm run bench:optimizer              # 400-guest optimizer benchmark (FULL + INCREMENTAL, real timings)
npm run lint                         # ESLint incl. module-boundary rules
npm run check                        # lint + tests
npm run dev:web                      # web app on http://localhost:5173, see "Web App" below

# AWS (see "AWS Deployment" below)
npm run build:lambda                 # bundle the Lambda functions into infra/dist
npm run aws:validate                 # sam validate with lint
npm run aws:build                    # build:lambda + sam build
npm run aws:validate-policies        # check all IAM policies with IAM Access Analyzer (reads only, needs an AWS session)
npm run test:dynamodb-aws            # repository contract on a temporary table in AWS
npm run aws:deploy                   # build and deploy the development stack
npm run smoke:aws                    # end-to-end test and measurements of the deployed stack
npm run web:env                      # write the public settings of the stack to apps/web/.env.local
npm run web:build                    # production build in apps/web/dist, for the deployed backend
npm run web:deploy                   # build and put it on Amplify Hosting
npm run e2e:web                      # the planner's workflow in Chrome, on the hosted site
npm run demo:seed                    # demo planner and 400-guest demo wedding in the deployed backend
```
The split between AWS Console and CLI/SAM tasks is defined in [ARCHITECTURE.md §11.5](./ARCHITECTURE.md#115-aws-console-vs-aws-cli--sam-cli-responsibilities). Run the measurements while nothing else is running.

### Local Backend
`npm run dev:backend` starts the whole backend in one Node.js process: the HTTP API, the optimization workflow and the event cleanup. It needs no AWS account and no database. **All data is in memory and gone when the server stops** (Ctrl+C).

- It listens on `http://127.0.0.1:3001/api/v1` and cannot be reached from other computers.
- It prints what you need: the address, a sign-in token and, with `--sample`, the path of the sample event.
- It refuses to start with `NODE_ENV=production` or inside Lambda, because its sign-in is not a real one.

Settings are optional. They come from the environment or from a file `.env`; copy [.env.example](./.env.example) to create one.

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `PORT` | `3001` | Port on `127.0.0.1`; `0` picks a free one. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent`. |
| `WEB_ORIGIN` | `http://localhost:5173` | The only web page that the browser lets use the API (CORS). |
| `LOCAL_AUTH_USERS` | one user with a random token | `<token>:<user>,<token>:<user>`, tokens of at least 8 characters. Two users show that nobody can open the events of somebody else. |

### API Testing
1. **Automatically**: `npm run smoke:backend` starts the server twice on a free port, without and with the sample wedding, goes through the main workflows over HTTP and stops it again. It exits with `1` if anything is wrong.
2. **By hand**: start the server and send the printed token. Every route except `/health` needs it. In PowerShell:

```powershell
$api = 'http://127.0.0.1:3001/api/v1'
$headers = @{ Authorization = 'Bearer <printed token>' }
Invoke-RestMethod "$api/health"
Invoke-RestMethod "$api/events" -Headers $headers
Invoke-RestMethod "$api/events" -Headers $headers -Method Post -ContentType 'application/json' -Body '{"name":"My wedding","eventDate":"2026-12-20"}'
Invoke-RestMethod "$api/events/<eventId>/import/sample" -Headers $headers -Method Post
Invoke-RestMethod "$api/events/<eventId>/optimize" -Headers $headers -Method Post -ContentType 'application/json' -Body '{"activateOnSuccess":true}'
Invoke-RestMethod "$api/events/<eventId>/plans/active" -Headers $headers
```

3. **DynamoDB**: `npm run test:dynamodb-aws` checks the adapter against the actual service, on a temporary table ([ARCHITECTURE.md §13.4](./ARCHITECTURE.md#134-dynamodb-verification-in-m6)). It passed on 2026-12-19. Docker, Java and DynamoDB Local are not needed for this project. If somebody has DynamoDB Local anyway, the repository contract can run against it. The tests create tables with names of their own and delete only those. Without the variable the command fails instead of passing without a test. It has never been run.

```powershell
$env:DYNAMODB_LOCAL_ENDPOINT = 'http://127.0.0.1:8000'; npm run test:dynamodb-local
```

All routes and their contracts are in [ARCHITECTURE.md §6](./ARCHITECTURE.md#6-rest-api-contracts-apiv1).

### AWS Deployment Identity
**Done once by the owner of the AWS account.** The root user can do everything and cannot be limited, so the scripts of this project refuse it. [infra/bootstrap/deployer.yaml](./infra/bootstrap/deployer.yaml) creates the IAM user `shaadi-seating-dev-deployer` instead, with permissions for this project only ([ARCHITECTURE.md §11.4](./ARCHITECTURE.md#114-iam-least-privilege)). No access keys are needed, for the root user or for this one.

1. **Create the identity, or update it.** Signed in as the account owner, in the root folder of the repository. The first command only reads; go on if it ends with "No errors or security warnings." Since M7, the same stack also contains the empty Amplify app for the web app, so **it has to be updated once before the first `npm run web:deploy`** (done on 2026-12-19). Later changes of the Amplify app, such as its rewrite rule or its headers, also need such an update. Steps 2 to 4 are not needed for an update.

```powershell
npm run aws:validate-policies
aws cloudformation deploy --region ap-south-1 --stack-name shaadi-seating-dev-identity --template-file infra/bootstrap/deployer.yaml --capabilities CAPABILITY_NAMED_IAM
```

2. **Give it a sign-in.** In the AWS Console: *IAM → Users → shaadi-seating-dev-deployer → Security credentials*. Choose *Enable console access* with a password of your own, then *Assign MFA device*. Do not create an access key.
3. **Sign in on this computer.** The browser must not be signed in as the root user any more; enter the account ID, the user name and the password.

```powershell
aws configure set region ap-south-1 --profile shaadi-dev
aws login --profile shaadi-dev
```

4. **Use this profile** in every terminal that works with AWS, and check it. The answer must end with `user/shaadi-seating-dev-deployer`.

```powershell
$env:AWS_PROFILE = 'shaadi-dev'
aws sts get-caller-identity --query Arn --output text
```

The deployer may change only an HTTP API and a user pool with the tag `Project=ShaadiSeatingSolver`, and may create and tag them only through CloudFormation. So do not remove this tag, and do not create them by hand.

If a deployment later fails with `AccessDenied`, add exactly the missing action to the template and repeat step 1. Do not attach administrator permissions.

### AWS Deployment
With the profile from above:

```powershell
npm run test:dynamodb-aws    # first: the database adapter on a temporary table, which is deleted at the end
npm run aws:deploy           # creates or updates the stack shaadi-seating-solver-dev in ap-south-1
npm run smoke:aws            # end-to-end test with 400 guests; add "-- --keep" to keep the sample event,
                             # or "-- --rounds=10" for measurements
```

- **Addresses**: `npm run aws:deploy` prints the outputs `ApiUrl`, `UserPoolId` and `UserPoolClientId`. The scripts for the web app read them by themselves.
- **See the changes before they are made**: in `infra/`, `sam deploy --no-execute-changeset`. Stop if it wants to replace or remove `DataTable` or `UserPool`.
- **Accounts**: visitors cannot sign up by themselves (parameter `AllowSelfSignUp`). Create a user with the pool ID from the outputs; Cognito sends the temporary password by email:

```powershell
aws cognito-idp admin-create-user --region ap-south-1 --user-pool-id <UserPoolId> --username <email> --user-attributes Name=email,Value=<email> Name=email_verified,Value=true
```

- **Temporary resources**: the test table `shaadi-contract-test-*` and the users `smoke-*@example.com` are deleted by the scripts themselves. If a computer was switched off in between, look for and delete what is left:

```powershell
aws dynamodb list-tables --region ap-south-1 --query "TableNames[?starts_with(@, 'shaadi-contract-test-')]"
aws dynamodb delete-table --region ap-south-1 --table-name <shaadi-contract-test-...>
```

- **Persistent data**: the table `shaadi-seating-dev` (weddings) and the user pool `shaadi-seating-dev` (accounts). Both are protected against deletion and stay even if the stack is deleted. The deployer may not delete them.
- **Cost**: every service is paid by use, and nothing runs while nobody uses it. The stack is **not free**: requests, stored data, backups and logs cost money beyond the free allowances of the account. Details in [ARCHITECTURE.md §11.6](./ARCHITECTURE.md#116-resources-and-cost).

### Web App

**On this computer.** `npm run dev:web` opens the app on `http://localhost:5173`, the only local address that the backend accepts.

| Backend | Preparation |
| :--- | :--- |
| Deployed in AWS | `npm run web:env` once (needs the profile `shaadi-dev`). Sign in with a Cognito user. |
| Local, without AWS | `npm run dev:backend -- --sample` in a second terminal, with `LOCAL_AUTH_USERS=local-token-alice:alice`. In `apps/web/.env.local`: the two lines at the end of [apps/web/.env.example](./apps/web/.env.example). The app is then signed in by itself. A production build ignores this token. |

All settings are public, because they are part of the files that every browser loads: `VITE_API_URL`, `VITE_AWS_REGION`, `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID`. Never add a secret to them.

**Online.** The app is at `https://main.d2q3x1flukypfm.amplifyapp.com`. To put a new version there:

```powershell
npm run web:deploy           # builds, uploads, and checks the site; prints its address
```

The API accepts exactly this address; it is set in [infra/samconfig.toml](./infra/samconfig.toml), as `WebAppOrigin`. Only for a new address, change it there and run:

```powershell
npm run aws:deploy           # allows exactly this address in the CORS settings of the API
npm run e2e:web              # the workflow of a planner in Chrome, on the hosted site
```

No callback or sign-out addresses are needed in Cognito, because the app has its own sign-in page (`ADR-024`).

**Demo wedding.** `npm run demo:seed` creates the demo planner and the event "Wedding of Ananya and Kabir" through the public API. What exists already stays as it is, so it can be repeated at any time. The email address and the password are in `.env.demo` in the root folder. Git ignores this file; do not share it. If it is lost, `npm run demo:seed -- --reset-password` sets a new password.

**Browser test.** `npm run e2e:web` uses a temporary user and a temporary event, and deletes both. It never touches the demo wedding. Add `-- --url=http://localhost:5173` to test the app on this computer (for the production build: `npm run web:build`, then `npm run preview -w @shaadi/web`), and `-- --shots=<folder>` for pictures of every screen.

---

## 8. Permanent Documentation Protocol

This protocol is a permanent requirement for all human developers and AI coding agents.

### Before Every Major Task
1. **Read** all four authoritative documents.
2. **Verify** that they match the repository state (`git status`, file tree).
3. **Use** them as the source of truth; do not deviate from defined schemas, IDs, contracts or module boundaries without updating the documents.

### After Every Completed Task
1. Update `PROJECT_CONTEXT.md` if functionality, setup, technologies or status changed.
2. Update `PROJECT_REQUIREMENTS.md` if requirements, acceptance criteria, scope or priorities changed.
3. Update `ARCHITECTURE.md` if design, models, schema, APIs, algorithms, infrastructure or decisions changed.
4. Append a dated entry to `DEVELOPMENT_LOG.md`: work done, files changed, commands executed, tests actually run with real results, known issues, next steps.
5. Cross-check all four documents for consistency (IDs, entity names, routes, statuses, priorities).
6. Use relative Markdown links only; no machine-specific paths.
7. Do not create additional authoritative documents.

### Debugging
Follow the debugging protocol in [ARCHITECTURE.md §13.1](./ARCHITECTURE.md#131-debugging-protocol): reproduce → isolate module → root cause → smallest safe fix → regression test → re-run relevant tests → broader tests when needed → update documentation.

### Git
Do not commit or push automatically; commit coherent, verified milestones only, with the user's approval.

### Truthfulness Rule
- If a document needs no change after a task, verify it and say so in `DEVELOPMENT_LOG.md`.
- **Never** invent test results, implementation status, deployment status or performance metrics.
