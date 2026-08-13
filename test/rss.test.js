import test from "node:test";
import assert from "node:assert/strict";
import { parseFeed } from "../src/rss.js";

test("parses RSS and Atom entries", () => {
  const rss = `<rss><channel><item><title><![CDATA[AI 工作流研究]]></title><link>https://example.com/a</link><description>新的 Codex 方法</description></item></channel></rss>`;
  const atom = `<feed><entry><title>Taskboard release</title><link href="https://example.com/b"/><summary>Version one</summary></entry></feed>`;
  assert.deepEqual(parseFeed(rss)[0].title, "AI 工作流研究");
  assert.equal(parseFeed(atom)[0].link, "https://example.com/b");
  assert.equal(parseFeed(rss)[0].fingerprint.length, 64);
});
