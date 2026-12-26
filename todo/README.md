# `todo/` — Persistent Project Plan

This folder is the **source of truth** for outstanding work on AwapiCompare.
It is committed to the repo so progress survives across sessions, branches,
contributors, and machines.

## Files

- **`plan.md`** — The canonical, checkbox-tracked task list. Organized by priority.
  Every actionable unit is a `- [ ]` checkbox.
- **`branches/<branch-name>.md`** *(optional)* — In-flight notes for long-lived
  feature branches. Use when you're mid-task and don't want to lose context.
  Delete the file when the branch merges.

## Rules

1. **Read `plan.md`** when choosing what to work on next.
2. **Tick a checkbox (`- [x]`) in the PR that completes the task**, so it
   lands on `main` together with the change. The PR template asks for this.
3. **Don't tick work in progress.** Keep notes in a branch file instead.
4. **If a task grows, split it** into sub-checkboxes rather than ticking a
   partial item.
5. **If scope changes**, update `plan.md` in a dedicated PR titled
   `plan: <reason>`; don't hide scope changes inside feature PRs.

## Workflow for agents continuing the plan

1. Open `todo/plan.md`.
2. Find the next unchecked item in the highest-priority section.
3. Implement it (with tests, per `AGENTS.md`).
4. Tick the box in the same commit/PR.
5. Repeat.
