---
name: ux-journey
description: >-
  Use when the owner runs a repeatable UX check on StreamIQ (`/ux-journey
  <journey>`, e.g. `/ux-journey evening`): one journey from `journeys/`, a
  black-box tester thread that knows nothing about the app and a white-box pass
  that instruments the same tasks, on the preview, with a scorecard compared to
  the previous run. Not for filing issues (the owner triages the report) and not
  for e2e tests.
disable-model-invocation: true
---

Owner-invoked only (`/ux-journey <journey>`). `<journey>` names
`.claude/skills/ux-journey/journeys/<journey>.md`. This thread is the
orchestrator: it sets up, starts the black-box tester, runs the white-box pass
itself, and writes the report. It files nothing on GitHub.

## Method

### Lenses and their sources

Every finding names one lens and the rule it breaks. A rule from no source below:
that's an opinion. It goes on the parked list, not in the findings.

| Lens | Sources (cite as) |
|---|---|
| Technical | Console errors and failed requests during a task; state that's wrong after a task (`state:` + what), against the journey's done-when |
| Usability | Nielsen's 10 heuristics (`N1` visibility of system status … `N10` help and documentation) |
| UI | 10-foot UI: Android TV guidelines (`ATV:` focus always visible, D-pad reaches everything, Back goes back one level, text ≥ 24 px at 1080p, overscan-safe margins) and tvOS HIG (`tvOS:` focus, the Menu/Back button); WCAG 2.2 AA (`WCAG 2.4.7`, `1.4.3`, …); touch targets (`WCAG 2.5.8` ≥ 24 px, `Material 48dp`, `HIG 44pt`) |

### Severity

- **High**: the task fails or would make a real person give up, or data or a
  security step goes wrong.
- **Medium**: the task succeeds, but only after a wrong turn, a guess or more
  than its budget.
- **Low**: the task succeeds within budget, but something slows it down or
  confuses (an unlabelled control, a focus jump).
- **Nit**: cosmetic, no effect on the task.

### Scorecard

Per task ID, for each pass: 🟢 done within budget, 🟡 done over budget or after a
wrong turn, 🔴 not done (gave up, blocked, wrong result), plus key presses (TV) or
taps (phone) and the time from the first input to done-when.

### Rules

- Every finding names the rule it breaks (from the table above).
- Anything off-script (outside the journey's tasks, or a wish without a rule)
  goes on the parked list, one line each.
- Every finding is tagged by source: `both` (both passes hit it), `black` (only
  the tester), `white` (only the instrumentation).

## 1. Setup

1. Read the journey file. Run ID = `<date>-<short commit>` (`git rev-parse --short HEAD`),
   with `-2`, `-3`, … when that folder exists; folder `C:\ux-runs\<journey>\<run ID>\`
   with `shots\`. Find the previous run: the newest other folder in
   `C:\ux-runs\<journey>\` that has a `report.md`.
2. Start a fresh preview, `/preview` skill rules (foreground, `timeout: 600000`):
   `npm run preview --prefix e2e -- down`, then `-- up`. `up` alone would reuse a
   running preview with the state it has; one the owner had running is restarted
   too, so say so.
3. Set up the journey's state in the browser the tester will use: the preview
   tab's **Default** profile (its tabs share storage per origin, across threads,
   so the tester's tab starts where yours left off; two devices = two origins,
   as the journey header says). Do exactly the journey header's **Setup** list: sign in,
   TV mode, pair (pairing is never part of a task), the history it needs. Then close
   your tabs.
4. Fresh tester rules, every run: copy `.claude/skills/ux-journey/tester/SKILL.md`
   to `C:\ux-blackbox\.claude\skills\ux-tester\SKILL.md` (overwrite; create the
   folders the first time). The folder is a T3 project named `ux-blackbox`
   (`t3_project_list`). Missing → the owner adds it once in T3 Code (an agent
   thread can't create projects); stop and say so. It holds nothing else: no
   repo, no notes.

## 2. Black-box pass

1. Launch the tester: `t3_thread_launch` with the `ux-blackbox` project's id,
   `runtimeMode: "approval-required"`, `modelSelection` `{instanceId: "claudeAgent",
   model: "claude-opus-5-6", options: {effort: "medium"}}` (the report header names
   it), title `ux-tester <run ID>`, and as message
   only: "Run the `ux-tester` skill." plus the journey's **Black-box brief** block,
   copied as it is (persona, the setup state in user words, the URL, the tasks in
   user words with their IDs). Nothing about the app beyond that block. A brief
   in several messages: `t3_thread_send` the next after each report.
2. Wait for it: `t3_thread_wait` (it returns after well under a minute whatever
   `timeoutMs` says; call again while `timedOut`, a TV pass takes about 5 min).
   Never touch the tester's tabs, not even to read one: a call from here takes
   the tab from it. The tester has no shell or file access, so its
   permission prompts are declined; a run that stalls on one is invalid.
3. Audit: `t3_thread_read` with `view: "activity"`, every page. Any tool call
   other than `preview_open`, `preview_resize`, `preview_act`, `preview_snapshot`,
   `preview_status`, `t3_preview_close`, `ToolSearch` or `Skill` (so also
   `preview_evaluate` and `preview_navigate`) makes the run **invalid**: say so at
   the top of the report, keep its verbatim report, and score its column `n/a`.
   A `preview_act` with a locator or selector doesn't: name it in the report's
   validity notes. The audit reads hundreds of items with screenshots: give it to
   a subagent (tool name → count, every call outside the list, every `preview_act`
   with a locator).
4. Keep every report it wrote (one per message of the brief) verbatim for the
   report.

## 3. White-box pass

Same tasks, same order, in your own preview tab (Default profile; a TV task at
1920×1080, a phone task in a second tab at the journey's phone address and
preset). Reset what the black-box pass changed first (the journey's **Reset** list).
Per task:

- Drive it the way the tester did (keys on the TV, taps on the phone); count
  inputs and time it. A tool call takes about 1.5 s: where the app has a timer
  (the player's control bar hides after 4 s), send the whole key sequence in one
  `preview_evaluate` (dispatch `keydown` on `document.activeElement`, and for OK
  on a button also `.click()` it: a synthetic Enter doesn't activate one; log the
  focused element after each) and leave that task's time out of the scorecard.
- After each step: `preview_snapshot` (console errors, failed requests); save a
  screenshot of every screen touched as `shots\<task>-<n>.png`.
- At done-when, check the state with `preview_evaluate` (read only) or the API,
  as the journey says.
- Then run the task's **edge scenarios** from the journey. Each one ends as
  `passed`, `failed` (a finding, source `white`) or `not run` with the reason,
  and gets its row in the report's Edge scenarios table: none is left out.
- Reproduce every black-box finding of that task and name its cause (component,
  file, or the request that failed).

Accessibility sweep, once, at the end: every path the white-box pass visited,
through `axe.mjs` (its own Chrome, as the journey's user):

```bash
MSYS_NO_PATHCONV=1 node .claude/skills/ux-journey/axe.mjs https://localhost:41111 <email> <tv|phone> "C:/ux-runs/<journey>/<run ID>/axe-<tv|phone>.json" <path> ...
```

Read each line's quoted page text before trusting a `clean`: a page scanned
while it showed an error or a notice is no result. Each axe violation is a UI
finding (`WCAG <sc>`), source `white`, unless the tester hit it too.

## 4. Report

`C:\ux-runs\<journey>\<run ID>\report.md`, in this format and order:

```markdown
# <journey> · <run ID>
Date · commit <sha> · journey v<version> · tester <model> · black-box valid: yes/no (why)

## Scorecard
| Task | Black-box | Keys/taps | Time | White-box | Keys/taps | Time | Previous run |
|---|---|---|---|---|---|---|---|
| E1 | 🟢 | 6 | 40 s | 🟢 | 6 | 35 s | 🟡 (black), 🟢 (white) |

## Findings
| ID | Task | Lens | Rule | Severity | Source | Repro | Screenshot | Issue |
|---|---|---|---|---|---|---|---|---|
| F1 | E2 | UI | ATV: focus visible | Medium | both | … | shots/E2-3.png | |

## Edge scenarios
One row per scenario in the journey, in its order.
| Task | Scenario | Result | Previous run |
|---|---|---|---|
| E6 | the heart's state survives a reload | passed | not run |
| E6 | un-favouriting removes it from Favorites | failed (F4) | passed |
| E8 | a second phone tab sees the same screen | not run: one phone tab in this preview | — |

## Compared to <previous run ID>
Fixed, new, still open (by finding rule + task, since IDs restart each run).

## Parked
- …

## Black-box report (verbatim)
…
```

The Issue column stays empty: the owner files what survives triage and names the
run ID in the issue. Then stop the preview (`/preview` stop), and hand back the
report's path and the scorecard in chat.
