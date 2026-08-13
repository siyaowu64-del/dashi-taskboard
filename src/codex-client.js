import { spawn } from "node:child_process";
import readline from "node:readline";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function resolveCodexCommand() {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  if (process.platform === "win32") {
    const pluginAppServer = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "plugins", ".plugin-appserver", "codex.exe");
    if (fs.existsSync(pluginAppServer)) return pluginAppServer;
  }
  return "codex";
}

export class CodexClient {
  constructor({ command = resolveCodexCommand(), onNotification = () => {} } = {}) {
    this.command = command; this.onNotification = onNotification; this.nextId = 1; this.pending = new Map(); this.proc = null;
  }

  async connect() {
    if (this.proc) return;
    this.proc = spawn(this.command, ["app-server"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.proc.on("error", err => this.rejectAll(err));
    this.proc.on("exit", code => { this.rejectAll(new Error(`Codex App Server 已退出 (${code})`)); this.proc = null; });
    readline.createInterface({ input: this.proc.stdout }).on("line", line => this.handle(line));
    this.proc.stderr.on("data", () => {});
    await this.request("initialize", { clientInfo: { name: "dashi_taskboard", title: "Dashi Taskboard", version: "0.1.0" } });
    this.notify("initialized", {});
  }

  handle(line) {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id); this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message || "Codex 请求失败")) : p.resolve(msg.result);
    } else if (msg.method) this.onNotification(msg);
  }
  rejectAll(err) { for (const p of this.pending.values()) p.reject(err); this.pending.clear(); }
  notify(method, params) { this.proc.stdin.write(`${JSON.stringify({ method, params })}\n`); }
  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.proc.stdin.write(`${JSON.stringify({ method, id, params })}\n`); });
  }
  async listThreads() {
    await this.connect(); const all = []; let cursor = null;
    do {
      const result = await this.request("thread/list", { cursor, limit: 100, sortKey: "updated_at", sortDirection: "desc", sourceKinds: ["cli", "vscode", "appServer", "exec", "unknown"] });
      all.push(...(result.data || [])); cursor = result.nextCursor;
    } while (cursor && all.length < 2000);
    return all;
  }
  async readThread(threadId) { await this.connect(); return (await this.request("thread/read", { threadId, includeTurns: true })).thread; }
  async startExecution(card, prompt) {
    await this.connect();
    const start = await this.request("thread/start", { ...(card.cwd ? { cwd: card.cwd } : {}), serviceName: "dashi-taskboard" });
    const threadId = start.thread.id;
    const turn = await this.request("turn/start", { threadId, input: [{ type: "text", text: prompt }], ...(card.cwd ? { cwd: card.cwd } : {}), approvalPolicy: "on-request" });
    return { threadId, turnId: turn.turn.id };
  }
  async continueExecution(threadId, prompt) {
    await this.connect(); await this.request("thread/resume", { threadId });
    return this.request("turn/start", { threadId, input: [{ type: "text", text: prompt }], approvalPolicy: "on-request" });
  }
  close() { this.proc?.kill(); this.proc = null; }
}
