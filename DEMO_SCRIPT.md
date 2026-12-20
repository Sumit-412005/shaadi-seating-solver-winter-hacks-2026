# Demo Video: Script and Recording Guide

**Target: 2:40. The limit is three minutes.** Everything shown is the real app and the real AWS console. The narration has about 300 words, which fits at a calm speed.

**The video only shows what is stored already.** Nothing is created, changed or optimized during the recording, so every take can be repeated as often as necessary.

## Before recording

### 1. Open the right event

The demo event is "Winter Grand Reception" with the ID `evt_01MA78P9JTBDC1VQW94DWT9W02`: 48 tables, 400 confirmed guests, an active seating plan with a seat for all 400, and no broken rule.

**There is a second event with the same name and without a plan. Do not use it.** The list of events shows both, so open the demo event by its address:

1. Open <https://main.d2q3x1flukypfm.amplifyapp.com> and sign in **before** recording. Never record the sign-in.
2. Open <https://main.d2q3x1flukypfm.amplifyapp.com/events/evt_01MA78P9JTBDC1VQW94DWT9W02>.
3. The overview must show "The seating plan is up to date", 400 confirmed and 400 seated. With "No seating plan yet", it is the wrong event.

### 2. What to click, and what not

Opening pages, filters, a table in the plan, and **Check** under "Check the numbers first" only read data.

**Do not click** these buttons, because they change data or start an optimization: **Find seats for 400 guests**, **Re-optimize**, **Go back to this plan**, **Move**, **Lock**, **Add guest**, **Add table**, **Edit event**, the pencil and the bin at a table, and anything that saves. Do not change answers on the page "Late RSVPs".

### 3. Browser tabs, in this order

| Tab | Content |
| :--- | :--- |
| 1 | The app, at the overview of the demo event (address above) |
| 2 | AWS console, region Mumbai: **Step Functions → State machines → `shaadi-seating-dev-optimization` → Executions**. Open the execution `job_01MA7AACF90CQEF3Y059SKCDH3` of 19 December 2026, 19:42 IST: it computed the plan of the demo event. The newer executions belong to another event. |
| 3 | AWS console: **Amplify → `shaadi-seating-dev-web` → branch `main`**, with the status "Deployed" |
| 4 | The app, at the [stored result of a late RSVP](https://main.d2q3x1flukypfm.amplifyapp.com/events/evt_01MA5FG3EM6FN31ZCHCWSE0821/plans/pln_01MA76MG7Z4V4K3QT21GT6Z1MV): plan 3 of the event "Wedding of Ananya and Kabir" |

### 4. Hide private information

The AWS console shows the **account number** in three places: the menu at the top right, the ARN in the details of an execution, and the address bar.

- Record the console with the browser in full screen (F11), so that the address bar is gone.
- Record or crop only the middle of the page: the graph and the status. Cut off the top bar and the "Details" panel, or blur them in the editor.
- Do not open logs, the Cognito users, IAM or billing.
- Close other tabs, bookmarks, notifications and `.env.demo`.

### 5. Settings

1920 × 1080, browser zoom 110 to 125 percent, 30 frames per second, a quiet room, microphone close to you. OBS Studio and the Windows Snipping Tool can both record the screen. It is easiest to record the screen first and speak the text over it afterwards.

## Script

### Scene 1: The problem (0:00 to 0:20)

| | |
| :--- | :--- |
| **Screen** | Tab 1, overview. Move the mouse slowly over "Confirmed 400", "Tables 48" and "Seated 400". |
| **Narration** | "It is a winter wedding with four hundred guests. The grandparents need a warm table, away from the draught. Some guests use a wheelchair. And two uncles must never sit together. Who sits where? This is Shaadi Seating Solver." |
| **Caption** | 400 guests. 48 tables. One winter wedding. |

### Scene 2: The guests and the tables (0:20 to 0:50)

| Time | Screen | Narration |
| :--- | :--- | :--- |
| 0:20 | Click **Guests**. In the filter "All needs", choose **Wheelchair**. Point at the labels "Wheelchair", "Needs warmth" and "Conflict". | "The planner enters the guests with their needs: a wheelchair seat, a place in the warmth, family and friends, and people who must be kept apart." |
| 0:36 | Click **Tables**. Point at "Warm tables 14", "Draughty tables 12" and "Wheelchair seats 27". | "Every table has a zone. Only fourteen are warm, and far more guests would like them than there are seats." |

**Caption:** Needs, conflicts, and 14 warm tables

### Scene 3: The seats (0:50 to 1:25)

| Time | Screen | Narration |
| :--- | :--- | :--- |
| 0:50 | Click **Optimize**, then **Check** at "Check the numbers first". Point at "Nothing speaks against a plan". | "First, the app checks whether a plan is possible at all: enough seats, enough warmth, enough wheelchair places." |
| 1:00 | Scroll to "Latest result", with "400 guests seated", then to **Valid: all 7 required rules are met**. | "Then one click starts the optimization, in the cloud. This is the stored result: all four hundred guests have a seat, and the server confirms all seven required rules." |
| 1:12 | Click **Seating plan**, then **Table 02**. Point at the first guest in the panel on the right. | "Here is every table, and for every guest there is a reason. Seema needs warmth and a wheelchair seat, and she sits with her family." |

**Caption:** 400 of 400 seated. All 7 required rules met.

### Scene 4: This runs on AWS (1:25 to 1:55)

| Time | Screen | Narration |
| :--- | :--- | :--- |
| 1:25 | Tab 2, the opened execution with the status **Succeeded**. | "This is the job that made this plan, in AWS Step Functions." |
| 1:31 | The **graph view**, with the green steps. Follow them with the mouse. | "Lambda functions check whether a plan is possible, run the optimizer, store the plan in DynamoDB, and verify it again. If a step fails, it is repeated." |
| 1:45 | Tab 3: the app in Amplify, with the status "Deployed". | "Amplify hosts the app. Cognito signs the planner in, and API Gateway protects every request." |

**Caption:** Step Functions · Lambda · DynamoDB · Amplify · Cognito · API Gateway

### Scene 5: The last-minute family (1:55 to 2:25)

| Time | Screen | Narration |
| :--- | :--- | :--- |
| 1:55 | Tab 4, "Plan 3", "Re-optimization". Point at "New in the plan 4". | "And if a family answers late? Here is a second sample wedding. The Bhatia family confirmed after the plan was made, and Anil needs a wheelchair seat." |
| 2:07 | Point at the big percentage in **What changed**: 404 of 404 guests keep their table. | "The app does not start again. It re-optimizes: four new guests have a seat, and everybody else keeps their table." |
| 2:17 | Scroll to the names of the new guests and to **Valid: all 7 required rules are met**. | "The planner sees exactly what changed." |

**Caption:** 4 new guests. 404 of 404 others keep their table.

The numbers belong to this stored result. After other late answers, a few guests can move. Three of the Bhatias sit together and Anil sits at another table, so do not say that the whole family shares a table.

### Scene 6: The end (2:25 to 2:40)

| | |
| :--- | :--- |
| **Screen** | Tab 1, click **Overview**: 400 seated, 0 without a seat, "The seating plan is up to date". |
| **Narration** | "Four hundred guests, each with the right seat, and a planner who can sleep. Shaadi Seating Solver, built on AWS for Winter Hacks." |
| **Caption** | Shaadi Seating Solver · main.d2q3x1flukypfm.amplifyapp.com |

## After recording

- [ ] Shorter than 3:00; best about 2:40.
- [ ] The video shows only the events above, and not the list of all events.
- [ ] No account number, password, token or private email address in any frame. Pause the video at every console scene and check.
- [ ] The Step Functions execution and the graph are easy to read.
- [ ] The voice is clear, and the captions are correct.
- [ ] Uploaded to YouTube as **public** or **unlisted**, not private.
- [ ] The link opens in a private browser window without a sign-in.

**Suggested title:** Shaadi Seating Solver: 400 wedding guests, one click, built on AWS

**Suggested description:** A seating planner for large winter weddings. It respects warm seating, wheelchairs and conflicts, and adapts the plan when a family answers late. Built with React, Node.js, AWS Step Functions, Lambda, DynamoDB, API Gateway, Cognito and Amplify for Winter Hacks 2026. Code: https://github.com/Sumit-412005/shaadi-seating-solver
