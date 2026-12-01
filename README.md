# Math 10C

Everything for Mr. Cathcart's Math 10C, in one site: https://rmcathcart-lab.github.io/math10c/

| Part | Where | Repo folder |
|---|---|---|
| **Practice** (students: homework with generated questions, sign-in, progress) | `/math10c/` | root (`index.html`, `js/`, `assets/`) |
| **Lessons** (projected from the iPad with Apple Pencil ink; students view the class notes with `?class=B`) | `/math10c/lessons/` | `lessons/` (see `lessons/README.md`, `lessons/LESSON_BRIEF.md`) |
| **Teacher dashboard** (Teacher Ledger) | `/math10c/teacher/` | `teacher/` |

The lesson pages share the practice site's calculator (`js/calc.js`) and KaTeX (`assets/katex`). Each has its own Apps Script
backend (`backend/Code.gs` = Teacher Ledger, `lessons/backend/Code.gs` = Teaching Ink).

**Publishing:** GitHub Pages builds from the `gh-pages` branch, so push `main` to both: `git push origin main main:gh-pages`.
(This replaces the old separate `math10C-practice` and `math10c-teaching` repos; their full history is included here.)

# Practice

Homework practice for every Math 10C lesson, built from the course booklets. Every question is a generator: it keeps the idea and difficulty of the booklet question and changes the numbers, so each student gets their own version (the same on every device) and a fresh one whenever they need it.

- **Students:** `index.html`. Sign in with the class code (or the class link/QR code), pick your name, make a 4-digit PIN.
- **Teacher:** `teacher/` (the Teacher Ledger). Needs the teacher key from the Apps Script project.

## How a question works

- Answers are checked as soon as the student presses **Check**.
- A recognised mistake (a missing factor pair, calling 161 prime, dividing by a non-prime on a ladder, …) gets a hint aimed at that mistake. A formatting slip (commas instead of ×, a repeated prime, a blank box) gets a nudge that doesn't use a try.
- After 3 wrong tries (2 for multiple choice) the answer and worked solution are shown, and the student finishes the question with a new version.
- Leaving the tab or window while a question is open gives that question new numbers and is logged for the teacher.
- Division ladders and factor trees are built step by step, and every step is checked.
- The on-screen calculator follows the TI-30XIIS layout and order of operations.

## Files

| Path | What it is |
|---|---|
| `js/core.js` | Seeded random numbers, number theory, answer parsing, KaTeX helpers |
| `js/kit.js` | Shared checkers with error diagnoses, and the lesson registry |
| `js/lessons/u1l*.js`, `u2l*.js` | Units 1 and 2: every assignment question plus the extra practice |
| `js/expr.js` | Reads typed answers (LaTeX or plain text): roots of any index, fractions, repeating decimals, π, variables |
| `js/kitx.js` | Checkers for radicals (mixed/entire), fractions, repeating decimals, rounding, ordering, tables; part builders `K.P.*` |
| `js/poly.js` | Unit 3: exact polynomial algebra (`HW.poly`), the polynomial answer checker `K.poly` / `K.P.poly` (exact equality + expanded/simplified nudges + classic-error diagnoses), the `poly` keypad, algebra tiles (`HW.tiles`) and area models (`HW.areaModel`). Tests: `tests/poly_test.js` |
| `js/widgets.js`, `js/widgets2.js`, `js/steps.js` | Answer inputs: number, list (chips), math (MathLive, with keypads for radicals, fractions, repeating decimals, variables), multiple choice, select, prime/composite with a proof, pairs, ordering, tables, labelled boxes, division ladder, factor tree |
| `js/calc.js` | The TI-30XIIS-style calculator |
| `js/app.js`, `js/ledger.js` | The student app, and syncing to the teacher's ledger |
| `js/catalog.js` | Units and lessons (a lesson is open once its lesson file exists) |
| `teacher/` | The teacher dashboard |
| `backend/Code.gs` | Google Apps Script backend (paste into the Apps Script project) |
| `tests/` | `node tests/gen_test.js [runs] [lessonId]` (every generator), `node tests/kitx_test.js` (the shared checkers), `node tests/mathlive_form_test.js` (answer keys typed the way the MathLive keyboard writes them), `node tests/calc_test.js`, `tests/e2e.py` (Playwright, against `backend/mock_server.js`) |

## Adding a lesson

1. Write `js/lessons/u1l2.js` with `HW.defineLesson({ id: 'u1l2', … questions: […], extra: […] })` (see `u1l1.js`). Each part has an `id`, a `level` (LIM BEG EMG PRG ADV MAS) and a `make(rng, shared)` that returns `{ prompt, input, check, key, answer, solution, hints }`.
2. Add a `<script>` tag for it in `index.html` and `teacher/index.html`. In `teacher/index.html` write it as `<script defer src=…>` like the others: the Teacher Ledger opens on its Live tab without waiting for the question bank (`teacher/fast.js`, and `partsIn` / `bankIn` in `teacher/dash.js`), so ledger code must not read `HW.lessons` while its file is loading. `tests/ledger_fast_test.py` checks the quick start.
3. Run `node tests/gen_test.js 300 u1l2` (one lesson at a time is quicker).

## Backend

`backend/Code.gs` runs as an Apps Script web app (Execute as: me · Who has access: Anyone) and writes to the "Math 10C Practice Ledger" spreadsheet: Roster, Attempts, Events, Progress, Days. Run `setup()` once; the teacher key is in Project Settings → Script properties. Put the web-app URL in `js/config.js`. After changing `Code.gs`, deploy a **new version of the same deployment** so the URL stays the same.

**Teacher dashboard: only what's new (2026-11-30).** Every `dash` answer carries a cursor (`cur`: where Attempts, Events and Days ended, and when Progress was read). `teacher/fast.js` keeps the class on the device and sends the cursor back (`&cur=…`); the ledger then reads and sends only the new Attempts and Events rows, the last 4000 Days rows and this class's Progress rows updated in the last read's 10 minutes before, and the page merges them (`F.mergeDash`). No cursor, or one the ledger can't vouch for (another spreadsheet, rows deleted by hand), gets the full answer as before. Attempts and Events must stay add-only (appendRow) and Days/Progress rows must never be deleted, or the cursor checks fall back to a full answer every time. Tests: `node tests/dash_inc_test.js` (the real Code.gs on an in-memory Apps Script, `tests/gas_emu.js`, with a year of made-up work) and `tests/dash_inc_e2e.py` (the real teacher page against `tests/dash_inc_server.js`).

**Ledger under load (2026-12-01).** With a class answering at once, check-ins queued for minutes and Google turned requests away (at most 30 run at once), the teacher's ledger included. Student pages now keep one send at a time, send answers at most every 15 s and saved work at most every 60 s (a "where I am" for the Live view within 5 s, on its own), and wait longer while the ledger is slow; closing the page still sends everything. Check-ins remember where each student's Days and Progress rows are (script cache, checked on every use). The teacher page backs off (15 s, 30, 60, 2 min) when the ledger can't be reached, and its "only what's new" copy matches rows by sheet row (cursor version 2). Tests: `tests/ledger_send_test.js`, `tests/checkin_rows_test.js`, `tests/student_send_e2e.py`, `tests/dash_inc_test.js`, `tests/dash_inc_e2e.py`.

**Nothing lost when Google turns a send away (2026-12-01, afternoon).** Student pages read each send's answer: anything but `{ ok: true }` (Google refuses requests when 30 are running, e.g. a class finishing together) goes again. Every event carries an id and the ledger skips ids it already wrote (script cache, 6 h; noted as each sheet write goes in, so a check-in that failed halfway is finished, never doubled). What a closing page sends with sendBeacon is also kept on the device (`hw:unsent`, at most 5 h) and goes again with the next send or the next visit. When the site opens, lessons where the device is further along than the ledger's saved copy are sent again, so a student whose last save was lost catches up on their next visit. Tests: `tests/resend_server_test.js`, `tests/ledger_send_test.js`, `tests/student_send_e2e.py`.


## Link to the teaching site

The home page shows a small **Lesson** card to the left of each assignment, and the lesson sidebar starts with a
**Go to the lesson** button. Both open the same lesson on the Math 10C Teaching site in a new tab (`HW.TEACHING` in
`js/catalog.js` lists the lessons it has), with `?class=<block>` so the student sees that class's notes. The block is the one set for the class in the dashboard's Settings; without one, a final letter
A–D in the class code (e.g. `10c-b`) is used, otherwise the link has no class.

## Teaching Hub (universal settings)

Bell times, days off, the semester schedule (which class is in which block), the universal calendar and sub plans live
in the Teaching Hub: https://rmcathcart-lab.github.io/teaching/ (repo `teaching`). It sends bell times and days off to
this ledger's backend, gives the current semester's classes their block, and reads and changes the class calendars
through `teacher/bridge.html` (keep `teacher/bridge.js` the same in math10c and math15). The course switcher (the badge in
the ledger's corner) comes from `teaching/js/courses.js`; `js/courses.js` here is only a fallback. The ledger opens a
class with `?class=<code>` and a tab with `?tab=<tab>` (the hub's universal bookmark uses these).
