import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import readline from "node:readline";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("MCP server initializes, lists tools, and serves its UI resource", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "dashi-mcp-"));
  const proc = spawn(process.execPath, ["src/server.js"], { cwd: path.resolve("."), env: { ...process.env, PLUGIN_DATA: data }, stdio: ["pipe", "pipe", "pipe"] });
  const rl = readline.createInterface({ input: proc.stdout }); const messages = [];
  rl.on("line", line => messages.push(JSON.parse(line)));
  const send = message => proc.stdin.write(`${JSON.stringify(message)}\n`);
  const waitFor = id => new Promise((resolve, reject) => { const timer=setInterval(()=>{const found=messages.find(m=>m.id===id);if(found){clearInterval(timer);resolve(found)}},10);setTimeout(()=>{clearInterval(timer);reject(new Error(`timeout ${id}`))},3000) });
  try {
    send({ id:1, method:"initialize", params:{ protocolVersion:"2025-06-18" } }); assert.equal((await waitFor(1)).result.serverInfo.name, "dashi-taskboard");
    send({ id:2, method:"tools/list", params:{} }); const tools=(await waitFor(2)).result.tools; assert.equal(tools.some(t=>t.name==="render_taskboard"),true); assert.equal(tools.some(t=>t.name==="scan_threads"),true);
    send({ id:3, method:"resources/read", params:{ uri:"ui://dashi-taskboard/v1.html" } }); const html=(await waitFor(3)).result.contents[0].text; assert.match(html,/积压事项/); assert.match(html,/requestDisplayMode/); assert.match(html,/进行中 WIP/); assert.match(html,/data-toggle-rule/);
    send({ id:4, method:"tools/call", params:{ name:"create_card", arguments:{ title:"MCP smoke card" } } }); assert.equal((await waitFor(4)).result.structuredContent.card.title,"MCP smoke card");
  } finally {
    const exited = new Promise(resolve => proc.once("exit", resolve));
    proc.kill(); await exited;
    for (let i=0;i<5;i++) { try { fs.rmSync(data,{recursive:true,force:true}); break; } catch { await new Promise(r=>setTimeout(r,50)); } }
  }
});
