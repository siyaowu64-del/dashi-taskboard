import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskStore, tokenize, similarity } from "../src/store.js";
import { resolveCodexCommand } from "../src/codex-client.js";

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dashi-test-"));
  const store = new TaskStore(path.join(dir, "test.sqlite"));
  return { store, clean: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("creates, updates, moves and archives a card with immutable events", () => {
  const { store, clean } = fixture();
  try {
    const card = store.createCard({ title: "跨对话功能索引", priority: "high", tags: ["平台能力"] });
    assert.equal(card.status, "backlog");
    store.updateCard(card.id, { acceptanceCriteria: "关联至少 10 个历史对话" });
    assert.equal(store.moveCard(card.id, "todo").status, "todo");
    assert.equal(store.moveCard(card.id, "in_progress").status, "in_progress");
    assert.equal(store.archiveCard(card.id).archivedAt !== null, true);
    assert.equal(store.getBoard().cards.length, 0);
    assert.equal(store.getBoard({ includeArchived: true }).cards[0].events.length >= 5, true);
  } finally { clean(); }
});

test("enforces WIP limits", () => {
  const { store, clean } = fixture();
  try {
    store.setSetting("wip_in_progress", 1);
    const a = store.createCard({ title: "A" }); const b = store.createCard({ title: "B" });
    store.moveCard(a.id, "in_progress");
    assert.throws(() => store.moveCard(b.id, "in_progress"), /WIP/);
  } finally { clean(); }
});

test("deduplicates and clusters related Codex threads", () => {
  const { store, clean } = fixture();
  try {
    const card = store.createCard({ title: "支付回调幂等性修复", cwd: "C:/shop" });
    const thread = { id: "thr_1", name: "支付回调幂等性修复方案", preview: "修复重复订单", cwd: "C:/shop" };
    assert.equal(store.upsertThread(thread).id, card.id);
    store.upsertThread(thread);
    assert.equal(store.getCard(card.id).threads.length, 1);
    const uncertain = store.upsertThread({ id: "thr_2", name: "全新的移动性能实验", preview: "", cwd: "C:/shop" });
    assert.equal(uncertain.status, "backlog"); assert.equal(uncertain.confidence < .55, true);
  } finally { clean(); }
});

test("token similarity is deterministic", () => {
  assert.equal(similarity(tokenize("跨对话功能索引"), tokenize("实现跨对话功能索引方案")) >= .5, true);
});

test("persists workflow settings and allows pausing automation rules", () => {
  const { store, clean } = fixture();
  try {
    store.setSetting("wip_in_progress", 6);
    store.setSetting("wip_review", 8);
    const rule = store.saveRule({ name: "AI 选题", config: { url: "https://example.com/feed.xml" } });
    store.saveRule({ ...rule, enabled: false });
    const board = store.getBoard();
    assert.deepEqual(board.settings, { inProgressWip: 6, reviewWip: 8 });
    assert.equal(board.rules[0].enabled, false);
    assert.equal(board.rules[0].config.url, "https://example.com/feed.xml");
  } finally { clean(); }
});

test("resolves a Codex command on every platform", () => {
  assert.equal(typeof resolveCodexCommand(), "string");
  assert.ok(resolveCodexCommand().length > 0);
});
