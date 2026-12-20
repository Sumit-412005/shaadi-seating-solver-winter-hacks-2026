# Shaadi Seating Solver: Project Write-up

Winter Hacks, December 2026 · [Live app](https://main.d2q3x1flukypfm.amplifyapp.com) · [Code](https://github.com/Sumit-412005/shaadi-seating-solver) · [README](./README.md)

## The problem

December is wedding season, and a big Indian wedding can have 400 guests. Somebody has to decide where each of them sits. The grandparents must stay away from the draught. Wheelchair users need a seat with space. Two uncles who do not speak must never share a table. Families want to sit together, and everybody would like one of the few warm tables.

Most planners do this in a spreadsheet, where every change breaks something else. And then, on the last evening, a family of four says that they are coming after all.

## The solution

Shaadi Seating Solver is a web app for wedding planners. They enter guests, families and tables, mark who needs warmth or a wheelchair seat, and note who must be kept apart. One click finds a seat for everybody.

- **Required rules (hard constraints) are never broken**: capacity, wheelchair seats, warm tables for those who need them, separated guests, one seat per confirmed guest.
- **Wishes (soft preferences) are met as far as possible**: families and friends together, preferred zones, well-filled tables.
- **Every seat has a reason** in plain words, so the planner can answer "Why am I sitting here?"
- **Late answers are no drama**: the app re-optimizes while almost everybody keeps their table, and shows exactly what changed before the planner accepts it.
- **It is honest**: if a plan is impossible, it says what is missing, for example four warm seats.

## How it works

The optimizer is a constraint-based search in plain JavaScript. It first seats the guests with the fewest options (greedy, most constrained first). If somebody does not fit, it repairs the plan or takes back earlier decisions within a fixed budget (bounded backtracking). Then it improves the plan with many small moves and swaps from several starts (multi-start simulated annealing). A separate validator checks the finished plan. It gives good, valid plans, not a proven optimum. No machine learning is involved.

## Where AWS fits

The app runs completely on AWS, in the Mumbai region:

- **Amplify Hosting** delivers the React app.
- **Cognito** signs the planners in.
- **API Gateway** receives all requests and refuses those without a valid token.
- **Lambda** runs the API and the optimizer.
- **Step Functions** is the heart of it. Every optimization is a workflow: check whether a plan is possible, optimize, store, verify, finish. It repeats failed steps and never leaves half a plan in use.
- **DynamoDB** stores guests, tables, plans and history. Transactions make sure that a whole family's RSVP is saved or nothing is.
- **CloudWatch** keeps the logs. The backend is defined as code with **AWS SAM**.

## Results

Verified on 19 December 2026 with a generated wedding of 400 confirmed guests and 48 tables:

- 400 of 400 guests seated on AWS, without breaking a required rule.
- About 1.2 seconds from the request to the stored plan, and 0.8 seconds for a re-optimization (medians).
- When a family of four confirms late, 399 or 400 of the other 400 guests keep their table.
- 1,356 automated tests pass on the development computer.
- Also passed on AWS: 110 database tests against DynamoDB, 37 of 37 steps of the end-to-end test, and 24 of 24 steps of the browser test on the live site.

A final audit followed, and the corrected version is online since 20 December. On this version, 24 of 24 read-only checks of the live site passed. The AWS tests above write data or start optimizations, and were not repeated after that deployment. The audit did not change the optimizer.

## Who it helps

Planners and families get back the evenings that they spend moving names around. More important are the guests: a grandmother sits in the warmth, a wheelchair user has a real place at the family's table, and nobody is forgotten when the list changes on the last day. The same approach fits receptions, conferences and community dinners.

## What is missing

There is no sign-up, password reset or event deletion on the screen, and no CSV import yet. Browser tests ran in Chrome only, and there was no formal accessibility audit.

## AI coding tools used

- **Claude Code** (Anthropic): architecture review, a large part of the code and tests, debugging, AWS integration and deployment support, and documentation.
- **Google Antigravity**: coding assistance and review during development.
- **ChatGPT** (OpenAI): project planning, architecture discussions, technical explanations, preparation of prompts, and help with the submission texts.

The project owner set the goals, made the decisions and reviewed the results. The app itself uses no AI model. The code is under the [MIT License](./LICENSE). Third-party packages and their licences are listed in the [README](./README.md#credits-and-licences).
