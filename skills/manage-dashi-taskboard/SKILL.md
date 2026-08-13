---
name: manage-dashi-taskboard
description: Manage the local Dashi Taskboard in Codex. Use when the user mentions 大事看板, dashi-taskboard, backlog, 待办, 进行中, 审核中, cross-conversation feature history, organizing Codex conversations, task priority, RSS collection, or asks to open, scan, create, move, execute, review, or archive a Dashi card.
---

# Manage Dashi Taskboard

Use the `dashiTaskboard` MCP tools. Keep the user's interaction inside Codex.

## Route the request

- Open or view the board: call `render_taskboard` directly.
- Capture an idea: call `create_card`; default to `backlog` unless the user says it is ready.
- Organize conversation history: call `scan_threads`. Do not ask the user to paste existing Codex conversations.
- Start work: move the card to `in_progress` with `autoExecute: true`. This creates a focused Codex task automatically.
- Review: read the card and its events. Use `continue_execution` for requested changes or `archive_card` when accepted.
- External content: use `save_rule` for RSS/Atom sources, then `sync_feed` when an immediate collection is requested.

## Preserve the philosophy

- Minimize human sorting and interruption.
- Put uncertain matches in backlog with low confidence; do not interrupt the user for every ambiguity.
- Keep four active columns fixed: backlog, todo, in_progress, review.
- Archive accepted work instead of adding a fifth active column.
- Never move RSS items directly to execution.
- Respect WIP errors; help the user finish or reprioritize existing work instead of bypassing the limit.
- Never delete or rewrite original Codex conversations.
