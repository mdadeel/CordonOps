# Operator console: UI plan

## Purpose

An operator console for one workflow: an incident is detected, measured, attributed (or declined),
checked by the safety chain, and then approved or refused. It is not a general dashboard.

## Principles

1. **Show measured numbers and refusals, never recompute them.** SLO math, the burn ladder, severity,
   attribution and the safety chain are computed by the core. The UI renders the results and their
   reasons. It never decides approval.
2. **Declines are first-class.** When attribution declines, the screen lists the missing evidence.
   It never fills the gap with a guess.
3. **Every refusal names its guard** and the evidence it used, with the age of any human change.
4. **Minimal and calm.** Neutral surfaces, dense tables, monospace for identifiers and numbers,
   one accent colour. Severity and status use text labels as well as colour.
5. **No animation.** No transitions, no motion, no auto-refreshing flashes.
6. **Keyboard and screen readers.** Semantic tables and landmarks, visible focus, links as links,
   no colour-only meaning.
7. **Times are shown in Asia/Dhaka (+06:00)**, the local time of the operators, with UTC on hover.

## Screens

| Route | Screen | Content |
| --- | --- | --- |
| `#/incidents` | Incident queue | One row per incident: id, title, status, severity, burn, failed requests, attribution state |
| `#/incidents/:id` | Incident detail | Summary, indicator and burn ladder, cause (or declined reasons), safety chain, evidence, audit line |
| `#/approvals` | Approval queue | Held actions with the refusing guard, its reason, and when it can be retried |
| `#/budget` | Error budget | Objective, 30-day budget, burn ladder for the worst incident, exclusions applied |

The app shell has a left navigation (current item marked with `aria-current`), a top bar with the
data source label, and a main region.

## Data

There is no API route yet (the backend skeleton has none), so the console reads a typed sample
generated from the corrected fixtures by the backend core. The API client is a single module; it
will switch to relative `fetch('/api/...')` calls when the routes exist. It never calls localhost.

F and G have no fixture in the repository, so their safety outcomes come from synthetic inputs and
are labelled as synthetic.

## Stack

React 19, Vite, TypeScript, TanStack Query (data access), Tailwind CSS v4 (styling). Routing is a
small hash router, so no extra dependency is needed.

## Out of scope for this iteration

Authentication, live updates, dark mode, charting libraries, and approval actions. The approve
button is shown disabled with the reason until the API can record an approval.
