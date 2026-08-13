const columns = [
  { id: "backlog", title: "积压事项", color: "amber", hint: "灵感与低置信度归并" },
  { id: "todo", title: "待办", color: "blue", hint: "目标清晰，等待执行" },
  { id: "in_progress", title: "进行中", color: "violet", hint: "Codex 正在聚焦执行" },
  { id: "review", title: "审核中", color: "green", hint: "检查结果，决定归档" }
];
const priorityLabel = { urgent: "P0", high: "P1", normal: "P2", low: "P3" };
let state = { cards: [], rules: [], settings: { inProgressWip: 3, reviewWip: 5 } };
let selected = null, dragged = null, query = "", archived = false;
const pending = new Map(); let seq = 1;

function bridge(method, params) {
  const id = seq++;
  window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function call(name, args = {}) {
  try {
    const result = window.openai?.callTool ? await window.openai.callTool(name, args) : await bridge("tools/call", { name, arguments: args });
    if (result?.isError) throw new Error(result.content?.[0]?.text || "操作失败");
    const data = result?.structuredContent || result;
    if (data?.board) state = data.board; else if (data?.cards) state = data;
    if (selected) selected = state.cards.find(c => c.id === selected.id) || null;
    render(); return data;
  } catch (error) { toast(error.message || String(error), true); throw error; }
}

window.addEventListener("message", event => {
  if (event.source !== window.parent) return;
  const msg = event.data; if (!msg || msg.jsonrpc !== "2.0") return;
  if (msg.id !== undefined && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(msg.error) : p.resolve(msg.result); return; }
  if (msg.method === "ui/notifications/tool-result") { const next = msg.params?.structuredContent; if (next?.cards) { state = next; render(); } }
});

const initial = window.openai?.toolOutput;
if (initial?.cards) state = initial;

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const date = value => value ? new Intl.DateTimeFormat("zh-CN", { month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit" }).format(new Date(value)) : "";

function render() {
  const all = state.cards || [];
  const filtered = all.filter(c => (archived ? !!c.archivedAt : !c.archivedAt) && (!query || `${c.title} ${c.description} ${(c.tags||[]).join(" ")}`.toLowerCase().includes(query.toLowerCase())));
  const urgent = all.filter(c => !c.archivedAt && ["urgent","high"].includes(c.priority)).slice(0, 3);
  document.getElementById("app").innerHTML = `
    <main class="shell ${selected ? "has-inspector" : ""}">
      <header class="topbar">
        <div class="brand"><span class="brandmark">大</span><div><strong>dashi-taskboard</strong><small>让功能穿过对话，而不是消失在对话里</small></div></div>
        <div class="toolbar">
          <label class="search"><span>⌕</span><input id="search" placeholder="搜索功能、标签、对话…" value="${esc(query)}"></label>
          <button class="ghost" data-action="scan" aria-label="扫描 Codex 对话">↻ 扫描对话</button>
          <button class="ghost" data-action="rules" aria-label="工作流与静默自动化">⚡ 自动化</button>
          <button class="primary" data-action="new">＋ 新建卡片</button>
          <button class="icon" data-action="fullscreen" title="全屏">⛶</button>
        </div>
      </header>
      <section class="focus-strip">
        <div class="focus-title"><span class="pulse"></span><span>优先关注</span></div>
        ${urgent.length ? urgent.map(c => `<button class="focus-item" data-card="${c.id}"><b class="prio ${c.priority}">${priorityLabel[c.priority]}</b><span>${esc(c.title)}</span><small>${c.executionStatus === "running" ? "AI 执行中" : columns.find(x=>x.id===c.status)?.title}</small></button>`).join("") : `<span class="focus-empty">目前没有 P0 / P1 任务，保持轻盈。</span>`}
        <button class="archive-toggle" data-action="archive">${archived ? "← 返回主看板" : "已完成归档 →"}</button>
      </section>
      ${archived ? archiveView(filtered) : `<section class="board">${columns.map(col => columnView(col, filtered)).join("")}</section>`}
      ${selected ? inspector(selected) : ""}
    </main>
    <div id="modal-root"></div><div id="toast"></div>`;
  bind();
}

function columnView(col, cards) {
  const items = cards.filter(c => c.status === col.id);
  const limit = col.id === "in_progress" ? state.settings.inProgressWip : col.id === "review" ? state.settings.reviewWip : null;
  return `<article class="column ${col.color}" data-column="${col.id}">
    <header><div><h2>${col.title}<span>${items.length}${limit ? ` / ${limit}` : ""}</span></h2><p>${col.hint}</p></div><button class="mini" data-add-status="${col.id}" aria-label="在${col.title}创建卡片">＋</button></header>
    <div class="dropzone">${items.length ? items.map(cardView).join("") : `<div class="empty">拖到这里<br><small>${col.id === "backlog" ? "先收下，再判断" : "当前列很清爽"}</small></div>`}</div>
  </article>`;
}

function cardView(c) {
  const running = c.executionStatus === "running" || c.executionStatus === "starting";
  return `<button class="card ${selected?.id === c.id ? "selected" : ""}" draggable="true" data-card="${c.id}">
    <span class="drag">⠿</span><div class="card-main"><div class="card-title">${esc(c.title)}</div>
    ${running ? `<div class="running"><i></i>AI 执行中</div>` : ""}
    ${c.description ? `<p>${esc(c.description.slice(0, 92))}</p>` : ""}
    <div class="tags">${(c.tags||[]).slice(0,3).map(t=>`<span>${esc(t)}</span>`).join("")}${c.confidence < .55 ? `<span class="uncertain">待整理</span>` : ""}</div>
    <footer><span class="prio ${c.priority}">${priorityLabel[c.priority]}</span><span>◌ ${c.threads?.length || 0}</span><time>${date(c.updatedAt)}</time></footer></div>
  </button>`;
}

function archiveView(cards) {
  return `<section class="archive"><header><div><h2>已完成归档</h2><p>完成不是消失。所有决策、对话与修改历史仍可检索。</p></div><b>${cards.length} 项</b></header><div class="archive-grid">${cards.length ? cards.map(c => `<button data-card="${c.id}" class="archive-card"><span>✓</span><div><b>${esc(c.title)}</b><small>${date(c.archivedAt)} · ${c.threads.length} 个关联对话</small></div></button>`).join("") : `<div class="empty-state">还没有已完成的任务。</div>`}</div></section>`;
}

function inspector(c) {
  return `<aside class="inspector"><header><button class="close" data-action="close">×</button><div class="eyebrow"><span class="prio ${c.priority}">${priorityLabel[c.priority]}</span>${c.executionStatus === "running" ? `<span class="running"><i></i>AI 执行中</span>` : `<span>${columns.find(x=>x.id===c.status)?.title || "已完成"}</span>`}</div><h1>${esc(c.title)}</h1><p>${esc(c.description || "尚未填写功能目标。")}</p></header>
    <div class="inspector-actions">${c.executionThreadId ? `<button data-action="open-thread">打开执行任务 ↗</button>` : ""}${c.status === "review" ? `<button class="success" data-action="complete">通过并归档</button><button data-action="revision">继续修改</button>` : ""}<button data-action="edit">编辑</button></div>
    <section><h3>功能脉络 <span>${c.events.length}</span></h3><div class="timeline">${c.events.length ? c.events.map(e=>`<div><i></i><time>${date(e.createdAt)}</time><b>${esc(e.title)}</b><p>${esc(e.detail)}</p></div>`).join("") : `<p class="muted">暂无历史</p>`}</div></section>
    <section><h3>关联对话 <span>${c.threads.length}</span></h3><div class="threads">${c.threads.length ? c.threads.map(t=>`<button data-thread="${esc(t.threadId)}"><span>◫</span><div><b>${esc(t.title)}</b><small>${esc(t.preview)}</small></div><time>${date(t.linkedAt)}</time></button>`).join("") : `<p class="muted">扫描 Codex 对话后，相关讨论会汇聚到这里。</p>`}</div></section>
    <section><h3>关键决策</h3><p class="prose">${esc(c.decisions || "尚未记录。")}</p></section>
    <section><h3>验收标准</h3><p class="prose">${esc(c.acceptanceCriteria || "尚未记录；执行时将使用默认完成与验证标准。")}</p></section>
    ${c.confidenceReason ? `<section class="confidence"><h3>归并说明</h3><p>${esc(c.confidenceReason)}</p></section>` : ""}
  </aside>`;
}

function bind() {
  document.getElementById("search")?.addEventListener("input", e => { query = e.target.value; render(); });
  document.querySelectorAll("[data-card]").forEach(el => el.addEventListener("click", () => { selected = state.cards.find(c=>c.id===el.dataset.card); render(); }));
  document.querySelectorAll(".card").forEach(el => {
    el.addEventListener("dragstart", e => { dragged = el.dataset.card; e.dataTransfer.effectAllowed = "move"; el.classList.add("dragging"); });
    el.addEventListener("dragend", () => { dragged = null; el.classList.remove("dragging"); });
    el.addEventListener("keydown", e => { if (e.altKey && ["ArrowLeft","ArrowRight"].includes(e.key)) { const c=state.cards.find(x=>x.id===el.dataset.card), i=columns.findIndex(x=>x.id===c.status)+(e.key==="ArrowRight"?1:-1); if(columns[i]) call("move_card",{cardId:c.id,status:columns[i].id,autoExecute:true}); } });
  });
  document.querySelectorAll("[data-column]").forEach(el => {
    el.addEventListener("dragover", e => { e.preventDefault(); el.classList.add("over"); });
    el.addEventListener("dragleave", () => el.classList.remove("over"));
    el.addEventListener("drop", e => { e.preventDefault(); el.classList.remove("over"); if (dragged) call("move_card", { cardId: dragged, status: el.dataset.column, autoExecute: true }); });
  });
  document.querySelectorAll("[data-add-status]").forEach(b=>b.addEventListener("click", e=>{e.stopPropagation(); openCardModal(null,b.dataset.addStatus)}));
  document.querySelectorAll("[data-action]").forEach(b=>b.addEventListener("click",()=>action(b.dataset.action)));
  document.querySelectorAll("[data-thread]").forEach(b=>b.addEventListener("click",()=>window.openai?.sendFollowUpMessage?.({prompt:`打开 Codex 任务 ${b.dataset.thread}`,scrollToBottom:false})));
}

function action(name) {
  if (name === "scan") return loadingCall("scan_threads", {}, "正在扫描并归并 Codex 对话…");
  if (name === "rules") return openRules();
  if (name === "new") return openCardModal();
  if (name === "fullscreen") return window.openai?.requestDisplayMode?.({ mode: "fullscreen" });
  if (name === "archive") { archived = !archived; selected = null; call("get_board", { includeArchived: archived, query }); }
  if (name === "close") { selected = null; render(); }
  if (name === "edit") return openCardModal(selected);
  if (name === "complete") return call("archive_card", { cardId: selected.id });
  if (name === "revision") return promptRevision();
  if (name === "open-thread") return window.openai?.sendFollowUpMessage?.({ prompt:`打开 Codex 任务 ${selected.executionThreadId}`, scrollToBottom:false });
}

function modal(content) { document.getElementById("modal-root").innerHTML=`<div class="modal-backdrop"><div class="modal">${content}</div></div>`; document.querySelector(".modal-backdrop").addEventListener("click",e=>{if(e.target===e.currentTarget)closeModal()}); }
function closeModal(){document.getElementById("modal-root").innerHTML=""}

function openCardModal(card=null,status="backlog") {
  modal(`<header><h2>${card?"编辑功能":"收下一个想法"}</h2><button class="close-modal">×</button></header><form id="card-form">
    <label>标题<input name="title" required maxlength="120" value="${esc(card?.title||"")}" placeholder="要推进的功能或想法"></label>
    <label>目标<textarea name="description" rows="3" placeholder="希望最终发生什么？">${esc(card?.description||"")}</textarea></label>
    <div class="form-row"><label>优先级<select name="priority">${["urgent","high","normal","low"].map(p=>`<option value="${p}" ${card?.priority===p?"selected":""}>${priorityLabel[p]} · ${{urgent:"紧急",high:"高",normal:"普通",low:"低"}[p]}</option>`).join("")}</select></label><label>标签<input name="tags" value="${esc((card?.tags||[]).join(", "))}" placeholder="前端, 研究"></label></div>
    <label>项目目录<input name="cwd" value="${esc(card?.cwd||"")}" placeholder="可选：关联的本地项目路径"></label>
    <label>验收标准<textarea name="acceptanceCriteria" rows="3">${esc(card?.acceptanceCriteria||"")}</textarea></label>
    ${card?`<label>关键决策<textarea name="decisions" rows="3">${esc(card.decisions||"")}</textarea></label>`:""}
    <footer><button type="button" class="cancel">取消</button><button class="primary" type="submit">${card?"保存修改":"存入看板"}</button></footer></form>`);
  document.querySelector(".close-modal").onclick=closeModal; document.querySelector(".cancel").onclick=closeModal;
  document.getElementById("card-form").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),data=Object.fromEntries(f);data.tags=data.tags.split(/[,，]/).map(x=>x.trim()).filter(Boolean);if(card){data.cardId=card.id;await call("update_card",data)}else{data.status=status;await call("create_card",data)}closeModal()};
}

function openRules() {
  modal(`<header><h2>工作流与静默自动化</h2><button class="close-modal">×</button></header><p class="modal-intro">控制同时推进的任务数量；外部内容始终先进入积压事项，不会越过人的优先级边界。</p>
    <form id="wip-form" class="settings-form"><h3>进行中的工作上限</h3><div class="form-row"><label>进行中 WIP<input name="inProgressWip" type="number" min="1" max="99" required value="${state.settings.inProgressWip}"></label><label>审核中 WIP<input name="reviewWip" type="number" min="1" max="99" required value="${state.settings.reviewWip}"></label></div><footer><button class="primary" type="submit">保存上限</button></footer></form>
    <div class="modal-section-title"><h3>内容源</h3><button type="button" id="sync-all">立即同步全部</button></div>
    <div class="rule-list">${state.rules.length?state.rules.map(r=>`<div><span class="rss">RSS</span><b>${esc(r.name)}</b><small>${esc(r.config.url)}</small><em>${r.lastError?"同步失败":r.enabled?(r.lastRunAt?`上次 ${date(r.lastRunAt)}`:"尚未同步"):"已暂停"}</em><span class="rule-actions"><button type="button" data-sync-rule="${r.id}">同步</button><button type="button" data-toggle-rule="${r.id}">${r.enabled?"暂停":"启用"}</button></span></div>`).join(""):`<div class="empty-state">还没有内容源。</div>`}</div>
    <form id="rule-form"><h3>添加 RSS / Atom 来源</h3><label>规则名称<input name="name" required placeholder="例如：AI 产品情报"></label><label>RSS / Atom 地址<input name="url" required type="url" placeholder="https://example.com/feed.xml"></label><div class="form-row"><label>包含关键词<input name="keywords" placeholder="AI, Codex"></label><label>自动标签<input name="tags" placeholder="研究, 选题"></label></div><footer><button class="primary" type="submit">添加规则</button></footer></form>`);
  document.querySelector(".close-modal").onclick=closeModal;
  document.getElementById("sync-all").onclick=()=>loadingCall("sync_feed",{},"正在同步内容源…");
  document.getElementById("wip-form").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);await call("update_settings",{inProgressWip:Number(f.get("inProgressWip")),reviewWip:Number(f.get("reviewWip"))});toast("工作上限已保存")};
  document.querySelectorAll("[data-sync-rule]").forEach(b=>b.onclick=()=>loadingCall("sync_feed",{ruleId:b.dataset.syncRule},"正在同步这个内容源…"));
  document.querySelectorAll("[data-toggle-rule]").forEach(b=>b.onclick=async()=>{const rule=state.rules.find(r=>r.id===b.dataset.toggleRule);if(!rule)return;const wasEnabled=rule.enabled;await call("save_rule",{id:rule.id,name:rule.name,type:rule.type,enabled:!wasEnabled,config:rule.config});toast(wasEnabled?"内容源已暂停":"内容源已启用")});
  document.getElementById("rule-form").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);await call("save_rule",{name:f.get("name"),config:{url:f.get("url"),keywords:f.get("keywords").split(/[,，]/).map(x=>x.trim()).filter(Boolean),tags:f.get("tags").split(/[,，]/).map(x=>x.trim()).filter(Boolean)}});closeModal()};
}

function promptRevision(){modal(`<header><h2>继续修改</h2><button class="close-modal">×</button></header><form id="revision-form"><label>审核意见<textarea name="feedback" rows="7" required placeholder="指出需要修正的结果、证据或边界"></textarea></label><footer><button type="button" class="cancel">取消</button><button class="primary">发回原 Codex 任务</button></footer></form>`);document.querySelector(".close-modal").onclick=closeModal;document.querySelector(".cancel").onclick=closeModal;document.getElementById("revision-form").onsubmit=async e=>{e.preventDefault();await call("continue_execution",{cardId:selected.id,feedback:new FormData(e.target).get("feedback")});closeModal()}}
async function loadingCall(name,args,msg){toast(msg);try{await call(name,args)}catch{} }
function toast(message,error=false){const el=document.getElementById("toast");if(!el)return;el.textContent=message;el.className=error?"show error":"show";setTimeout(()=>el.className="",3200)}

render();
