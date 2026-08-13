import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), ".dashi-taskboard");
fs.mkdirSync(dataDir, { recursive: true });
let event = {};
try { event = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
fs.writeFileSync(path.join(dataDir, "scan-needed.json"), JSON.stringify({ at: new Date().toISOString(), sessionId: event.session_id || null, cwd: event.cwd || null }));
