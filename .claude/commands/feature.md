---
description: Plan a change with Opus, build each task in a forked Sonnet session in its own worktree, test it with Sonnet, and report back
argument-hint: <what to build or fix>
---

Build this for Bayut Axia: $ARGUMENTS

Run these steps in order. Nothing is merged or pushed without the user's OK.

## 1. Plan (Opus, medium effort)
- Pick a short slug for the change. The plan's path is `<repo root>/.claude/plans/<slug>.md` (absolute path; forks read it from there).
- Run the **planner** subagent with the request and that path.
- Show the user the plan's summary, its tasks, and which can run in parallel. Ask them to approve it (with AskUserQuestion: Approve / Change it). Stop until they approve. If they ask for changes, run the planner again with their notes.

## 2. Build: one forked session per task
- Group the tasks into sessions: tasks the plan marks parallel-safe each get their own session; tasks that depend on each other, or share a file, or add a migration, go in one session in order.
- Before starting any session, make sure `.claude/agents`, `.claude/commands` and `.claude/scripts` are committed on the current branch (a worktree is cut from the branch tip). If they aren't, tell the user and stop.
- For each session, call `start_session` with `initiation: "user_asked"` (the user ran /feature and approved the plan), `context: "fork"`, `use_worktree: true`, `model: "sonnet"`, a short title ("<slug>: task N"), and this brief:

  > You are the implementer for task N of the plan at `<absolute plan path>`. Follow `.claude/agents/implementer.md`: run `bash .claude/scripts/worktree-setup.sh` (add `--web` if the task's Checks include web), implement only task N, run `bash .claude/scripts/check.sh <checks>`, and commit on this branch. Then run the **tester** subagent with the plan path and task N. If it returns FAIL, fix its findings and run the tester again, at most twice. Never push, merge or switch branches. Report: your branch name, the commit hash(es), the tester's verdict, and anything left undone.

- If `start_session` isn't available (for example in the terminal CLI), do the same without forks, one task at a time: run the **implementer** subagent with `isolation: "worktree"`, then the **tester** subagent pointed at that worktree's path, with the same fix loop.

## 3. Collect
- Don't poll. When each session reports back, check its work: `git log` and `git diff main...<branch>` for that branch, and that the tester's verdict was PASS.
- Report to the user in one short table: task, branch, commits, verdict, anything left. Link each session.
- Ask the user whether to merge the passing branches into the current branch. Merge only on their yes, one at a time, running `bash .claude/scripts/check.sh all` after the last merge. Never push.
