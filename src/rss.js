import { createHash } from "node:crypto";

const decode = value => String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const tag = (block, names) => { for (const name of names) { const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i")); if (m) return decode(m[1]); } return ""; };

export function parseFeed(xml) {
  const blocks = [...String(xml).matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].map(m => m[2]);
  return blocks.map(block => {
    const href = block.match(/<link[^>]+href=["']([^"']+)/i)?.[1] || tag(block, ["link", "guid", "id"]);
    const title = tag(block, ["title"]); const summary = tag(block, ["description", "summary", "content"]);
    return { title, link: href, summary, publishedAt: tag(block, ["pubDate", "published", "updated"]), fingerprint: createHash("sha256").update(`${href}|${title}`).digest("hex") };
  }).filter(x => x.title);
}

export async function syncFeeds(store, { ruleId = null } = {}) {
  const rules = store.getBoard().rules.filter(r => r.enabled && r.type === "rss" && (!ruleId || r.id === ruleId));
  const result = { rules: rules.length, imported: 0, errors: [] };
  for (const rule of rules) {
    try {
      const response = await fetch(rule.config.url, { headers: { "user-agent": "dashi-taskboard/0.1" }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const include = (rule.config.keywords || []).map(x => x.toLowerCase()); const exclude = (rule.config.exclude || []).map(x => x.toLowerCase());
      for (const item of parseFeed(await response.text())) {
        const hay = `${item.title} ${item.summary}`.toLowerCase();
        if (include.length && !include.some(k => hay.includes(k))) continue;
        if (exclude.some(k => hay.includes(k))) continue;
        if (store.db.prepare("SELECT 1 FROM events WHERE source_id=?").get(`rss:${item.fingerprint}`)) continue;
        const card = store.createCard({ title: item.title, description: item.summary.slice(0, 500), tags: [...(rule.config.tags || []), "RSS"], confidence: 1, source: rule.name });
        store.addEvent(card.id, "rss_imported", `由 ${rule.name} 自动采集`, item.link, `rss:${item.fingerprint}`); result.imported++;
      }
      store.updateRuleRun(rule.id);
    } catch (error) { store.updateRuleRun(rule.id, error.message); result.errors.push({ rule: rule.name, error: error.message }); }
  }
  return result;
}
