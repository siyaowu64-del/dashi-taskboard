#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { TaskStore } from "./store.js";
import { CodexClient } from "./codex-client.js";
import { syncFeeds } from "./rss.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI_URI = "ui://dashi-taskboard/v1.html";
const store = new TaskStore();
let codex = null;

function getCodex() {
  if (!codex) codex = new CodexClient({ onNotification: handleCodexNotification });
  return codex;
}

function handleCodexNotification(message) {
  if (message.method !== "turn/completed") return;
  const threadId = message.params?.threadId;
  if (!threadId) return;
  const row = store.db.prepare("SELECT id FROM cards WHERE execution_thread_id=? AND archived_at IS NULL").get(threadId);
  if (!row) return;
  const status = message.params?.turn?.status;
  if (status === "completed") {
    store.updateCard(row.id, { executionStatus: "completed" });
    try { store.moveCard(row.id, "review"); } catch { store.addEvent(row.id, "attention", "执行完成，审核列已满", "请释放审核中 WIP 后手动移动"); }
  } else store.updateCard(row.id, { executionStatus: status || "attention" });
}

const schemas = {
  empty: { type: "object", properties: {}, additionalProperties: false },
  cardId: { type: "object", properties: { cardId: { type: "string" } }, required: ["cardId"], additionalProperties: false }
};

const tools = [
  tool("render_taskboard", "打开大事看板", "在 Codex 内打开全屏四列任务看板。用户说打开、查看或进入大事看板时使用。", schemas.empty, true),
  tool("get_board", "读取看板", "读取卡片、关联对话、历史、规则与 WIP 设置。", { type: "object", properties: { query: { type: "string" }, includeArchived: { type: "boolean" } }, additionalProperties: false }),
  tool("create_card", "创建卡片", "把灵感或任务加入大事看板。", { type: "object", properties: { title: { type: "string" }, description: { type: "string" }, status: { enum: ["backlog","todo","in_progress","review"] }, priority: { enum: ["urgent","high","normal","low"] }, tags: { type: "array", items: { type: "string" } }, cwd: { type: "string" }, acceptanceCriteria: { type: "string" } }, required: ["title"], additionalProperties: false }),
  tool("update_card", "更新卡片", "更新功能卡片内容。", { type: "object", properties: { cardId: { type: "string" }, title: { type: "string" }, description: { type: "string" }, priority: { enum: ["urgent","high","normal","low"] }, tags: { type: "array", items: { type: "string" } }, cwd: { type: ["string","null"] }, acceptanceCriteria: { type: "string" }, decisions: { type: "string" }, openQuestions: { type: "string" }, nextStep: { type: "string" } }, required: ["cardId"], additionalProperties: false }),
  tool("move_card", "移动卡片", "在四个状态间移动卡片。进入进行中时默认自动创建 Codex 执行任务。", { type: "object", properties: { cardId: { type: "string" }, status: { enum: ["backlog","todo","in_progress","review"] }, position: { type: "number" }, autoExecute: { type: "boolean" } }, required: ["cardId","status"], additionalProperties: false }),
  tool("archive_card", "完成并归档", "审核通过后归档完成的卡片。", schemas.cardId),
  tool("scan_threads", "扫描 Codex 对话", "读取本机 Codex 历史任务，自动按功能归并；不确定内容静默进入积压事项。", schemas.empty),
  tool("link_thread", "关联对话", "把指定 Codex 对话关联到功能卡片。", { type: "object", properties: { cardId: { type: "string" }, threadId: { type: "string" } }, required: ["cardId","threadId"], additionalProperties: false }),
  tool("start_execution", "启动 Codex 执行", "为功能卡片生成聚焦上下文并创建新的 Codex 执行任务。", schemas.cardId),
  tool("continue_execution", "继续修改", "把审核意见发送到原 Codex 执行任务，并将卡片返回进行中。", { type: "object", properties: { cardId: { type: "string" }, feedback: { type: "string" } }, required: ["cardId","feedback"], additionalProperties: false }),
  tool("save_rule", "保存自动化规则", "创建或更新 RSS/Atom 静默采集规则。", { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, type: { enum: ["rss"] }, enabled: { type: "boolean" }, config: { type: "object", properties: { url: { type: "string" }, keywords: { type: "array", items: { type: "string" } }, exclude: { type: "array", items: { type: "string" } }, tags: { type: "array", items: { type: "string" } } }, required: ["url"], additionalProperties: false } }, required: ["name","config"], additionalProperties: false }),
  tool("sync_feed", "同步内容源", "立即同步已启用的 RSS/Atom 来源。", { type: "object", properties: { ruleId: { type: "string" } }, additionalProperties: false }),
  tool("update_settings", "更新看板设置", "更新进行中或审核中的 WIP 上限。", { type: "object", properties: { inProgressWip: { type: "integer", minimum: 1, maximum: 99 }, reviewWip: { type: "integer", minimum: 1, maximum: 99 } }, additionalProperties: false })
];

function tool(name, title, description, inputSchema, renders = false) {
  const item = { name, title, description, inputSchema, annotations: { readOnlyHint: ["render_taskboard","get_board"].includes(name), destructiveHint: false, openWorldHint: ["sync_feed"].includes(name) } };
  if (renders) item._meta = { ui: { resourceUri: UI_URI }, "openai/outputTemplate": UI_URI };
  return item;
}

function result(data, text = "操作完成", meta = undefined) {
  return { content: [{ type: "text", text }], structuredContent: data, ...(meta ? { _meta: meta } : {}) };
}
function failure(error) { return { isError: true, content: [{ type: "text", text: error?.message || String(error) }] }; }

function executionPrompt(card, histories = []) {
  return `你正在执行 Dashi Taskboard 中的一项聚焦任务。\n\n功能：${card.title}\n目标：${card.description || "按标题完成该功能"}\n项目目录：${card.cwd || "使用当前工作环境"}\n优先级：${card.priority}\n已确认决策：${card.decisions || "暂无"}\n验收标准：${card.acceptanceCriteria || "实现目标、运行相关验证并总结结果"}\n开放问题：${card.openQuestions || "暂无"}\n下一步：${card.nextStep || "自行检查代码库并完成最合适的实现"}\n\n关联历史（只作背景，当前结构化目标优先）：\n${histories.join("\n\n---\n\n").slice(0, 50000) || card.threads.map(t => `${t.title}: ${t.preview}`).join("\n") || "无"}\n\n直接完成这项任务。保持范围聚焦，验证结果；需要用户授权时正常请求，不要扩展到无关工作。`;
}

function collectText(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectText(item, out);
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) if (["text","content","message","input","output","summary"].includes(key)) collectText(item, out);
  return out;
}

async function startExecution(cardId) {
  const card = store.getCard(cardId); if (!card) throw new Error("卡片不存在");
  const histories = [];
  for (const ref of card.threads.slice(0, 12)) {
    try { const thread = await getCodex().readThread(ref.threadId); histories.push(`${ref.title}\n${collectText(thread.turns).join("\n").slice(-10000)}`); } catch { histories.push(`${ref.title}\n${ref.preview}`); }
  }
  store.updateCard(cardId, { executionStatus: "starting" });
  const execution = await getCodex().startExecution(card, executionPrompt(card, histories));
  store.updateCard(cardId, { executionThreadId: execution.threadId, executionStatus: "running" });
  store.addEvent(cardId, "execution_started", "AI 执行中", `Codex 任务 ${execution.threadId}`, `execution:${execution.threadId}`);
  return store.getCard(cardId);
}

async function callTool(name, args = {}) {
  switch (name) {
    case "render_taskboard": return result(store.getBoard(), "大事看板已打开", { "openai/widgetDescription": "四列功能任务看板与跨对话开发历史" });
    case "get_board": return result(store.getBoard(args), "已读取看板");
    case "create_card": return result({ card: store.createCard(args), board: store.getBoard() }, "卡片已创建");
    case "update_card": { const { cardId, ...patch } = args; return result({ card: store.updateCard(cardId, patch), board: store.getBoard() }, "卡片已更新"); }
    case "move_card": {
      const before = store.getCard(args.cardId); const card = store.moveCard(args.cardId, args.status, args.position);
      if (args.status === "in_progress" && before?.status !== "in_progress" && args.autoExecute !== false) {
        try { await startExecution(args.cardId); }
        catch (error) { store.updateCard(args.cardId, { executionStatus: "attention" }); store.addEvent(args.cardId, "attention", "自动执行未能启动", error.message); throw error; }
      }
      return result({ card: store.getCard(args.cardId), board: store.getBoard() }, "卡片已移动");
    }
    case "archive_card": return result({ card: store.archiveCard(args.cardId), board: store.getBoard() }, "任务已完成并归档");
    case "scan_threads": {
      const threads = await getCodex().listThreads(); let linked = 0, created = 0;
      const known = new Set(store.getBoard({ includeArchived: true }).cards.flatMap(c => c.threads.map(t => t.threadId)));
      const executions = new Set(store.getBoard({ includeArchived: true }).cards.map(c => c.executionThreadId).filter(Boolean));
      for (const thread of threads) {
        if (known.has(thread.id) || executions.has(thread.id)) continue;
        const count = store.getBoard().cards.length; store.upsertThread(thread); store.getBoard().cards.length > count ? created++ : linked++;
      }
      store.setSetting("last_thread_scan", Date.now());
      return result({ scanned: threads.length, created, linked, board: store.getBoard() }, `扫描 ${threads.length} 个对话，新建 ${created} 张卡片，关联 ${linked} 个对话`);
    }
    case "link_thread": { const thread = await getCodex().readThread(args.threadId); return result({ card: store.linkThread(args.cardId, thread), board: store.getBoard() }, "对话已关联"); }
    case "start_execution": return result({ card: await startExecution(args.cardId), board: store.getBoard() }, "Codex 执行任务已启动");
    case "continue_execution": {
      const card = store.getCard(args.cardId); if (!card?.executionThreadId) throw new Error("该卡片没有可继续的执行任务");
      await getCodex().continueExecution(card.executionThreadId, `审核反馈：\n${args.feedback}\n\n请根据反馈继续修改，完成后重新运行验证并总结。`);
      store.moveCard(args.cardId, "in_progress", null, { skipWip: true }); store.updateCard(args.cardId, { executionStatus: "running" });
      store.addEvent(args.cardId, "revision_requested", "根据审核意见继续修改", args.feedback);
      return result({ card: store.getCard(args.cardId), board: store.getBoard() }, "审核意见已发送到原 Codex 任务");
    }
    case "save_rule": return result({ rule: store.saveRule(args), board: store.getBoard() }, "自动化规则已保存");
    case "sync_feed": return result({ sync: await syncFeeds(store, args), board: store.getBoard() }, "内容源同步完成");
    case "update_settings": {
      if (args.inProgressWip) store.setSetting("wip_in_progress", args.inProgressWip);
      if (args.reviewWip) store.setSetting("wip_review", args.reviewWip);
      return result(store.getBoard(), "设置已更新");
    }
    default: throw new Error(`未知工具：${name}`);
  }
}

function uiHtml() {
  const css = ["taskboard.css", "taskboard-settings.css"].map(file => fs.readFileSync(path.join(ROOT, "web", file), "utf8")).join("\n");
  const js = fs.readFileSync(path.join(ROOT, "web", "taskboard.js"), "utf8");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="app"></div><script type="module">${js}</script></body></html>`;
}

async function handle(message) {
  const { id, method, params = {} } = message;
  if (id === undefined) return null;
  try {
    if (method === "initialize") return { id, result: { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "dashi-taskboard", version: "0.1.0" } } };
    if (method === "ping") return { id, result: {} };
    if (method === "tools/list") return { id, result: { tools } };
    if (method === "tools/call") return { id, result: await callTool(params.name, params.arguments || {}) };
    if (method === "resources/list") return { id, result: { resources: [{ uri: UI_URI, name: "Dashi Taskboard", title: "大事 Taskboard", mimeType: "text/html;profile=mcp-app" }] } };
    if (method === "resources/templates/list") return { id, result: { resourceTemplates: [] } };
    if (method === "resources/read" && params.uri === UI_URI) return { id, result: { contents: [{ uri: UI_URI, mimeType: "text/html;profile=mcp-app", text: uiHtml(), _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } } }] } };
    return { id, error: { code: -32601, message: `Method not found: ${method}` } };
  } catch (error) { return { id, result: failure(error) }; }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async line => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const response = await handle(msg); if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
});
function shutdown() { codex?.close(); store.close(); process.exit(0); }
process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);

let backgroundBusy = false;
async function backgroundSweep() {
  if (backgroundBusy) return;
  const marker = path.join(process.env.PLUGIN_DATA || path.join(process.env.USERPROFILE || process.env.HOME || ".", ".dashi-taskboard"), "scan-needed.json");
  if (!fs.existsSync(marker)) return;
  backgroundBusy = true;
  try {
    const threads = await getCodex().listThreads();
    const known = new Set(store.getBoard({ includeArchived: true }).cards.flatMap(c => c.threads.map(t => t.threadId)));
    const executions = new Set(store.getBoard({ includeArchived: true }).cards.map(c => c.executionThreadId).filter(Boolean));
    for (const thread of threads) if (!known.has(thread.id) && !executions.has(thread.id)) store.upsertThread(thread);
    fs.rmSync(marker, { force: true }); store.setSetting("last_thread_scan", Date.now());
  } catch {} finally { backgroundBusy = false; }
}
const sweepTimer = setInterval(backgroundSweep, 60_000); sweepTimer.unref();
const feedTimer = setInterval(() => syncFeeds(store).catch(() => {}), 6 * 60 * 60 * 1000); feedTimer.unref();
setTimeout(backgroundSweep, 2500).unref();
