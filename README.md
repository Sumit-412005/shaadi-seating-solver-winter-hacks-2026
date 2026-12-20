# Shaadi Seating Solver

**Smart seating optimization for large winter weddings.**

Built for [Winter Hacks](https://www.wemakedevs.org/aws/winter) (WeMakeDevs with AWS Builder Center, December 2026).

**Live app: <https://main.d2q3x1flukypfm.amplifyapp.com>** (accounts are created by the administrator, so there is no public sign-up)

![The seating plan: every table with its guests, and the reason for every seat](docs/screenshots/seating-plan.png)

## The problem

It is a December wedding with 400 guests. The grandparents must not sit in the draught. Some guests use a wheelchair. Two uncles must never share a table. Every family wants to sit together, and everybody wants the same warm tables. When the plan is finally done, a family of four calls: "We are coming after all!"

On paper or in a spreadsheet, every change breaks something else. Shaadi Seating Solver finds a seat for everybody in seconds, checks every required rule, and adapts the plan to late answers while almost everybody keeps their table.

## What it does

| Area | Features |
| :--- | :--- |
| **Guests** | Guests and families, RSVP status, wheelchair and warm-seating needs, preferred zones, friends, and guests who must not sit together. Search and filters. |
| **Tables** | Capacity, shape, wheelchair seats, and the zone: warm, neutral or draughty. |
| **Optimization** | A check whether a plan is possible at all, then an optimization in the cloud with its real state on the screen. The server verifies every plan before it can be used. |
| **Late RSVPs** | Change the answers of a whole family at once, re-optimize, and see exactly who moves before you accept the new plan. |
| **Seating plan** | A drawing of every table. Search, highlight, move or swap guests, lock seats, export as CSV. |
| **Explanations** | Every seat has a reason in one sentence, such as "Requires warm seating; seated with 6 of 8 other family members". |
| **History** | All plans and the important changes. |

| | |
| :--- | :--- |
| ![Overview with guests, seats and plan status](docs/screenshots/overview.png) **Overview** | ![Guests with wheelchair and warmth needs](docs/screenshots/guests.png) **Guests and their needs** |
| ![Tables with zones and wheelchair seats](docs/screenshots/tables.png) **Tables and zones** | ![Result with all required rules met](docs/screenshots/optimization-result.png) **Result: rules and wishes** |

**After a late RSVP**, the app shows what changed. Here, four new guests have seats, and 399 of 400 others stay at their table:

![What changed after a family of four confirmed late](docs/screenshots/rsvp-result.png)

All people in the pictures are generated sample data.

## Architecture

```mermaid
flowchart LR
    Planner([Wedding planner]) --> Web["React web app"]
    Amplify["Amplify Hosting"] -. delivers .-> Web
    Web -- "sign-in (SRP)" --> Cognito["Amazon Cognito"]
    Web -- "HTTPS + access token" --> APIGW["API Gateway<br/>HTTP API"]
    APIGW -. "checks the token" .-> Cognito
    APIGW --> Api["Lambda<br/>API function"]
    Api <--> DB[("DynamoDB")]
    Api -- "starts a job" --> SFN

    subgraph SFN["Step Functions: optimization workflow"]
        direction TB
        Check["Load data and<br/>check feasibility"] --> Solve["Optimize and<br/>store the plan"]
        Solve --> Verify["Verify the<br/>stored plan"]
        Verify --> Finish["Finish the job"]
    end

    SFN <-- "each step is a<br/>Lambda function" --> DB
    Api -. logs .-> CW["CloudWatch Logs"]
    SFN -. logs .-> CW
```

The browser never waits for the optimizer. It starts a job, the API answers at once, and the app asks for the job's state until the plan is stored and verified. If the numbers rule out a plan, the workflow skips the optimizer and reports why.

| AWS service | What it does here |
| :--- | :--- |
| **Amplify Hosting** | Delivers the React app over HTTPS. |
| **Cognito** | Signs planners in and issues the access tokens. |
| **API Gateway** | Receives every request and refuses those without a valid token. |
| **Lambda** | Runs the API, the five workflow tasks with the optimizer, and the cleanup of deleted events. |
| **Step Functions** | Runs an optimization step by step, with retries and a defined end after failures. |
| **DynamoDB** | Stores events, guests, tables, plans, jobs and history. |
| **CloudWatch** | Keeps structured logs, without names or tokens. |
| **SAM / CloudFormation, IAM** | Describe the infrastructure as code, with a separate minimal role for each kind of function. |

## How the optimizer works

It is a constraint-based search written in plain JavaScript. It is **not** machine learning, and no AI model is used at runtime.

**Required rules** (hard constraints) are never broken: table capacity, separated conflicts, wheelchair seats, warm tables for those who need them, exactly one seat for every confirmed guest, none for the others, and no seat used twice. **Wishes** (soft preferences) are met as far as possible and give a score: families together, friends together, preferred zones, well-filled tables, and few changes after a late RSVP.

1. **Feasibility check.** Simple counting finds impossible weddings first, for example fewer warm seats than guests who need one, and names the shortage.
2. **Greedy, most constrained first.** The guests with the fewest possible tables get a seat before the others.
3. **Bounded backtracking and repair.** If somebody does not fit, the solver moves others out of the way, or takes back earlier decisions, within a fixed budget.
4. **Multi-start simulated annealing.** From the valid plan, it tries many small moves and swaps, several times over, and keeps the best plan. Every move must respect the required rules.
5. **Independent check.** A separate validator examines the complete plan, and the backend does it again after storing it.

The same data and the same seed give the same plan. The result is a valid, good plan, not a proven optimum. Details: [ARCHITECTURE.md §8](./ARCHITECTURE.md#8-seating-optimization-packagesoptimizer).

## Verified results

The audited version is online since 20 December 2026. The tests on the development computer and the read-only checks belong to this version. The other rows are from 19 December, before the final audit: those tests write data or start optimizations, and they were not repeated after the last deployment. The audit did not change the optimizer. Sources and conditions are in [ARCHITECTURE.md](./ARCHITECTURE.md) and [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md).

| Check | Result |
| :--- | :--- |
| Automated tests on a development computer | 1,356 passed, in 81 files |
| Read-only checks of the live site after the last deployment, 20 December | 24 of 24 |
| Database tests against the real DynamoDB service | 110 passed |
| End-to-end test of the deployed backend | 37 of 37 steps |
| Complete browser test on the hosted site (Chrome) | 24 of 24 steps |
| 400 guests, 48 tables, on AWS | 400 of 400 seated, no required rule broken |
| Complete optimization on AWS, request to stored plan | median 1.2 s (11 jobs) |
| Re-optimization on AWS after RSVP changes | median 0.8 s (12 jobs) |
| Guests who keep their table when a family of four confirms late | 399 or 400 of 400 |

## Technology

JavaScript (ES modules, JSDoc) on Node.js 24 · React 19, Vite, Tailwind CSS, React Router · AWS Lambda, Step Functions, API Gateway, DynamoDB, Cognito, Amplify Hosting, CloudWatch · AWS SAM, esbuild · Vitest, fast-check, React Testing Library, Playwright, ESLint

```text
packages/domain        data model, input rules, sample wedding
packages/validator     required rules, feasibility, scoring
packages/optimizer     the seating optimizer
packages/persistence   DynamoDB access
packages/backend       API, services, workflow tasks
apps/web               React app
infra                  SAM template, state machine, deployment and test scripts
```

## Run it on your computer

You need **Node.js 24 or newer**, npm 10 or newer, and Git. No AWS account is necessary: the local backend keeps its data in memory.

```bash
git clone https://github.com/Sumit-412005/shaadi-seating-solver-winter-hacks-2026.git
cd shaadi-seating-solver
npm ci
```

1. Copy `.env.example` to `.env`. No change is needed.
2. Create `apps/web/.env.local` with these two lines:

   ```text
   VITE_API_URL=http://localhost:3001/api/v1
   VITE_LOCAL_TOKEN=local-token-alice
   ```

3. Start the backend with the 400-guest sample wedding, and the web app in a second terminal:

   ```bash
   npm run dev:backend -- --sample
   npm run dev:web
   ```

4. Open <http://localhost:5173>. You are signed in already. All data is gone when the backend stops.

| Command | Purpose |
| :--- | :--- |
| `npm run check` | Lint and all tests |
| `npm run smoke:backend` | Main workflows against a local backend over HTTP |
| `npm run bench:optimizer` | Benchmark of the optimizer with 400 guests |
| `npm run build -w @shaadi/web` | Production build. It needs the Cognito settings from [apps/web/.env.example](./apps/web/.env.example), because the local sign-in does not exist in production. |

## Deploy to AWS

The app runs in `ap-south-1` (Mumbai). The infrastructure is in [infra/template.yaml](./infra/template.yaml) and the [state machine](./infra/statemachine/optimization-workflow.asl.json).

```bash
npm run aws:deploy    # backend: tables, functions, API, workflow
npm run smoke:aws     # end-to-end test of the deployed backend
npm run web:deploy    # build and upload the web app
npm run demo:seed     # demo planner and a 400-guest wedding
```

The scripts refuse to run as the root user and need a deployment identity that the account owner creates once. The complete guide is in [PROJECT_CONTEXT.md §7](./PROJECT_CONTEXT.md#aws-deployment-identity). The services are paid by use and are not free.

## Limitations

- No screens for deleting an event, signing up or resetting a password.
- Guests can be imported from JSON, not yet from CSV.
- The plan is a list of table drawings, not a map of the room.
- No formal accessibility audit. Browser tests run in Chrome only.
- The optimizer is a heuristic. On very hard inputs it can end without a plan, and it then says so.
- Tested with up to four optimizations at the same time, not with many simultaneous users.

## AI tools

AI coding tools were used to build this project:

- **Claude Code** (Anthropic): architecture review, a large part of the code and tests, debugging, AWS integration and deployment support, and documentation.
- **Google Antigravity**: coding assistance and review during development.
- **ChatGPT** (OpenAI): project planning, architecture discussions, technical explanations, preparation of prompts, and help with the submission texts.

The project owner set the goals, made the decisions, reviewed the milestones and controls the AWS account. The app itself contains no AI model.

## Credits and licences

The code in this repository was written for this project during the hackathon. It is available under the [MIT License](./LICENSE), copyright (c) 2026 Sumit Singha Roy.

The licence does not cover third-party work. The project uses these packages, which keep their own licences. They are installed through npm and not copied into the repository:

- [React](https://react.dev), [React Router](https://reactrouter.com), [Vite](https://vite.dev), [Tailwind CSS](https://tailwindcss.com) (MIT)
- [AWS SDK for JavaScript](https://github.com/aws/aws-sdk-js-v3), [AWS Amplify JavaScript](https://github.com/aws-amplify/amplify-js), [Playwright](https://playwright.dev) (Apache-2.0)
- [Lucide](https://lucide.dev) icons (ISC)
- Fonts [Marcellus](https://fontsource.org/fonts/marcellus) and [Instrument Sans](https://fontsource.org/fonts/instrument-sans), through Fontsource (SIL Open Font License 1.1)
- Development tools: Vitest, ESLint, fast-check, Testing Library, jsdom, esbuild, JSONata, aws-sdk-client-mock (MIT), yaml (ISC). Some of their own dependencies have other licences, such as MPL-2.0 (Lightning CSS) and CC BY 4.0 (the browser data of caniuse-lite).

The idea "Shaadi Seating Solver" comes from the Winter Hacks project list. No template, stock image or other foreign asset is used.

## Documentation

[PROJECT_CONTEXT.md](./PROJECT_CONTEXT.md) · [PROJECT_REQUIREMENTS.md](./PROJECT_REQUIREMENTS.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [DEVELOPMENT_LOG.md](./DEVELOPMENT_LOG.md) · [SUBMISSION_WRITEUP.md](./SUBMISSION_WRITEUP.md) · [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) · [LICENSE](./LICENSE)
