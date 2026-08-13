import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const STATUSES = ["backlog", "todo", "in_progress", "review"];
export const PRIORITIES = ["urgent", "high", "normal", "low"];

function json(value, fallback = []) {
  try { return JSON.parse(value ?? ""); } catch { return fallback; }
}

export class TaskStore {
  constructor(filename = null) {
    const dataDir = process.env.PLUGIN_DATA || path.join(os.homedir(), ".dashi-taskboard");
    fs.mkdirSync(filename ? path.dirname(filename) : dataDir, { recursive: true });
    this.filename = filename || path.join(dataDir, "dashi.sqlite");
    this.db = new DatabaseSync(this.filename);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cards (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'backlog', priority TEXT NOT NULL DEFAULT 'normal',
        tags TEXT NOT NULL DEFAULT '[]', cwd TEXT, acceptance_criteria TEXT NOT NULL DEFAULT '',
        decisions TEXT NOT NULL DEFAULT '', open_questions TEXT NOT NULL DEFAULT '', next_step TEXT NOT NULL DEFAULT '',
        confidence REAL NOT NULL DEFAULT 1, confidence_reason TEXT, execution_thread_id TEXT,
        execution_status TEXT, position REAL NOT NULL DEFAULT 0, archived_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS card_threads (
        card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', preview TEXT NOT NULL DEFAULT '',
        cwd TEXT, source TEXT NOT NULL DEFAULT 'codex', linked_at TEXT NOT NULL,
        PRIMARY KEY(card_id, thread_id)
      );
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        type TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
        source_id TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'rss',
        config TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_events_source ON events(source_id) WHERE source_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_cards_status_position ON cards(status, position);
      CREATE INDEX IF NOT EXISTS idx_card_threads_thread ON card_threads(thread_id);
    `);
    const defaults = { wip_in_progress: "3", wip_review: "5", last_thread_scan: "0" };
    const stmt = this.db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)");
    for (const [key, value] of Object.entries(defaults)) stmt.run(key, value);
  }

  close() { this.db.close(); }
  now() { return new Date().toISOString(); }
  setting(key, fallback = null) { return this.db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value ?? fallback; }
  setSetting(key, value) { this.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value)); }

  hydrate(row) {
    if (!row) return null;
    return {
      id: row.id, title: row.title, description: row.description, status: row.status,
      priority: row.priority, tags: json(row.tags), cwd: row.cwd,
      acceptanceCriteria: row.acceptance_criteria, decisions: row.decisions,
      openQuestions: row.open_questions, nextStep: row.next_step,
      confidence: row.confidence, confidenceReason: row.confidence_reason,
      executionThreadId: row.execution_thread_id, executionStatus: row.execution_status,
      position: row.position, archivedAt: row.archived_at,
      createdAt: row.created_at, updatedAt: row.updated_at,
      threads: this.db.prepare("SELECT * FROM card_threads WHERE card_id=? ORDER BY linked_at DESC").all(row.id).map(t => ({
        threadId: t.thread_id, title: t.title, preview: t.preview, cwd: t.cwd, source: t.source, linkedAt: t.linked_at
      })),
      events: this.db.prepare("SELECT * FROM events WHERE card_id=? ORDER BY created_at DESC LIMIT 80").all(row.id).map(e => ({
        id: e.id, type: e.type, title: e.title, detail: e.detail, sourceId: e.source_id, createdAt: e.created_at
      }))
    };
  }

  getCard(id) { return this.hydrate(this.db.prepare("SELECT * FROM cards WHERE id=?").get(id)); }

  getBoard({ query = "", includeArchived = false } = {}) {
    const where = [includeArchived ? "1=1" : "archived_at IS NULL"];
    const args = [];
    if (query.trim()) {
      where.push("(title LIKE ? OR description LIKE ? OR tags LIKE ?)");
      args.push(...Array(3).fill(`%${query.trim()}%`));
    }
    const priorityOrder = "CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END";
    const rows = this.db.prepare(`SELECT * FROM cards WHERE ${where.join(" AND ")} ORDER BY ${priorityOrder}, position, updated_at DESC`).all(...args);
    const cards = rows.map(row => this.hydrate(row));
    const rules = this.db.prepare("SELECT * FROM rules ORDER BY created_at DESC").all().map(r => ({
      id: r.id, name: r.name, type: r.type, config: json(r.config, {}), enabled: !!r.enabled,
      lastRunAt: r.last_run_at, lastError: r.last_error, createdAt: r.created_at, updatedAt: r.updated_at
    }));
    const settings = { inProgressWip: Number(this.setting("wip_in_progress", 3)), reviewWip: Number(this.setting("wip_review", 5)) };
    return { cards, rules, settings, generatedAt: this.now() };
  }

  createCard(input = {}) {
    const title = String(input.title || "").trim();
    if (!title) throw new Error("卡片标题不能为空");
    const status = STATUSES.includes(input.status) ? input.status : "backlog";
    const priority = PRIORITIES.includes(input.priority) ? input.priority : "normal";
    const id = randomUUID(); const now = this.now();
    const position = this.db.prepare("SELECT COALESCE(MAX(position), -1)+1 AS n FROM cards WHERE status=? AND archived_at IS NULL").get(status).n;
    this.db.prepare(`INSERT INTO cards(id,title,description,status,priority,tags,cwd,acceptance_criteria,decisions,open_questions,next_step,confidence,confidence_reason,position,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, title, input.description || "", status, priority, JSON.stringify(input.tags || []), input.cwd || null,
      input.acceptanceCriteria || "", input.decisions || "", input.openQuestions || "", input.nextStep || "", input.confidence ?? 1, input.confidenceReason || null, position, now, now);
    this.addEvent(id, "created", "创建卡片", input.source || "手动创建");
    return this.getCard(id);
  }

  updateCard(id, patch = {}) {
    const current = this.getCard(id); if (!current) throw new Error("卡片不存在");
    const map = {
      title: "title", description: "description", priority: "priority", tags: "tags", cwd: "cwd",
      acceptanceCriteria: "acceptance_criteria", decisions: "decisions", openQuestions: "open_questions", nextStep: "next_step",
      confidence: "confidence", confidenceReason: "confidence_reason", executionThreadId: "execution_thread_id", executionStatus: "execution_status"
    };
    const sets = []; const values = [];
    for (const [key, col] of Object.entries(map)) if (Object.hasOwn(patch, key)) {
      if (key === "priority" && !PRIORITIES.includes(patch[key])) throw new Error("无效优先级");
      sets.push(`${col}=?`); values.push(key === "tags" ? JSON.stringify(patch[key] || []) : patch[key]);
    }
    if (!sets.length) return current;
    sets.push("updated_at=?"); values.push(this.now(), id);
    this.db.prepare(`UPDATE cards SET ${sets.join(",")} WHERE id=?`).run(...values);
    this.addEvent(id, "updated", "更新卡片", Object.keys(patch).join("、"));
    return this.getCard(id);
  }

  moveCard(id, status, position = null, { skipWip = false } = {}) {
    if (![...STATUSES, "archived"].includes(status)) throw new Error("无效状态");
    const current = this.getCard(id); if (!current) throw new Error("卡片不存在");
    if (status === "archived") return this.archiveCard(id);
    if (!skipWip && status !== current.status) {
      const limit = status === "in_progress" ? Number(this.setting("wip_in_progress", 3)) : status === "review" ? Number(this.setting("wip_review", 5)) : Infinity;
      const count = this.db.prepare("SELECT COUNT(*) AS n FROM cards WHERE status=? AND archived_at IS NULL").get(status).n;
      if (count >= limit) throw new Error(`${status === "in_progress" ? "进行中" : "审核中"}已达到 WIP 上限 ${limit}`);
    }
    const nextPos = position ?? this.db.prepare("SELECT COALESCE(MAX(position), -1)+1 AS n FROM cards WHERE status=? AND archived_at IS NULL").get(status).n;
    this.db.prepare("UPDATE cards SET status=?,position=?,archived_at=NULL,updated_at=? WHERE id=?").run(status, nextPos, this.now(), id);
    this.addEvent(id, "moved", "移动状态", `${current.status} → ${status}`);
    return this.getCard(id);
  }

  archiveCard(id) {
    const current = this.getCard(id); if (!current) throw new Error("卡片不存在");
    const now = this.now();
    this.db.prepare("UPDATE cards SET archived_at=?,updated_at=? WHERE id=?").run(now, now, id);
    this.addEvent(id, "archived", "审核通过并归档", "任务已完成");
    return this.getCard(id);
  }

  addEvent(cardId, type, title, detail = "", sourceId = null) {
    try { this.db.prepare("INSERT INTO events(id,card_id,type,title,detail,source_id,created_at) VALUES(?,?,?,?,?,?,?)").run(randomUUID(), cardId, type, title, detail || "", sourceId, this.now()); } catch (e) {
      if (!String(e.message).includes("UNIQUE")) throw e;
    }
  }

  linkThread(cardId, thread) {
    const now = this.now();
    this.db.prepare(`INSERT OR IGNORE INTO card_threads(card_id,thread_id,title,preview,cwd,source,linked_at) VALUES(?,?,?,?,?,?,?)`)
      .run(cardId, thread.id, thread.name || thread.preview || "未命名对话", thread.preview || "", thread.cwd || null, "codex", now);
    if (this.db.prepare("SELECT changes() AS n").get().n) this.addEvent(cardId, "thread_linked", "关联 Codex 对话", thread.name || thread.preview || thread.id, `thread:${thread.id}`);
    return this.getCard(cardId);
  }

  findCardForThread(thread) {
    const existing = this.db.prepare("SELECT card_id FROM card_threads WHERE thread_id=?").get(thread.id);
    if (existing) return this.getCard(existing.card_id);
    const needle = tokenize(thread.name || thread.preview || "");
    if (!needle.length) return null;
    let best = null; let score = 0;
    for (const row of this.db.prepare("SELECT * FROM cards WHERE archived_at IS NULL").all()) {
      if (thread.cwd && row.cwd && thread.cwd !== row.cwd) continue;
      const next = similarity(needle, tokenize(row.title));
      if (next > score) { score = next; best = row; }
    }
    return score >= 0.55 ? this.hydrate(best) : null;
  }

  upsertThread(thread) {
    let card = this.findCardForThread(thread);
    if (!card) {
      const title = cleanTitle(thread.name || thread.preview || "未整理的 Codex 对话");
      card = this.createCard({ title, description: thread.preview || "", cwd: thread.cwd, confidence: 0.45, confidenceReason: "未找到高置信度的同功能卡片，已静默放入积压事项", source: "Codex 自动索引" });
    }
    return this.linkThread(card.id, thread);
  }

  saveRule(input = {}) {
    if (!String(input.name || "").trim()) throw new Error("规则名称不能为空");
    const id = input.id || randomUUID(); const now = this.now();
    this.db.prepare(`INSERT INTO rules(id,name,type,config,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,type=excluded.type,config=excluded.config,enabled=excluded.enabled,updated_at=excluded.updated_at`)
      .run(id, input.name.trim(), input.type || "rss", JSON.stringify(input.config || {}), input.enabled === false ? 0 : 1, now, now);
    return this.getBoard().rules.find(r => r.id === id);
  }

  updateRuleRun(id, error = null) {
    this.db.prepare("UPDATE rules SET last_run_at=?,last_error=?,updated_at=? WHERE id=?").run(this.now(), error, this.now(), id);
  }
}

export function tokenize(text) {
  const stop = new Set(["the","and","with","for","from","功能","任务","实现","支持","修改","优化","开发","一下","这个"]);
  const raw = String(text).toLowerCase().replace(/\[[^\]]+\]/g, " ");
  const tokens = raw.match(/[\p{Script=Han}]+|[a-z0-9_-]{2,}/gu) || [];
  const expanded = [];
  for (const token of tokens) {
    if (/^[\p{Script=Han}]+$/u.test(token)) {
      if (token.length === 2) expanded.push(token);
      else for (let i = 0; i < token.length - 1; i++) expanded.push(token.slice(i, i + 2));
    } else expanded.push(token);
  }
  return [...new Set(expanded)].filter(x => !stop.has(x));
}
export function similarity(a, b) { const B = new Set(b); const hit = a.filter(x => B.has(x)).length; return hit / Math.max(1, Math.min(a.length, b.length)); }
export function cleanTitle(text) { return String(text).replace(/^\s*(请|帮我|能否|please)\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 72) || "未整理事项"; }
