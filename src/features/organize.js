/* RedactPad 2.0 — organize (Track O1): views (boards, smart lists, tags), tiles with tags / template icon / due badge,
   Ctrl+K quick switcher, due dates (badges, "Due soon" list, unlock toast, the card panel's date + tag inputs),
   board drag-reorder and emoji. Also owns in renderer.js: renderShell, renderNav, renderCards, visibleCards, findCard, openFound,
   cardMenu, wireDrag, showBoardForm, showBoardManager, boardColorPicker, wireBoardColors.
   view = {type:"board"} (the board in boardId) | {type:"smart", id} | {type:"tag", tag}. Search is a global overlay on top of the
   view: typing never changes `view`, so clearing the search shows the previous view again. */

const ORG_SMART = [
  { id: "pinned", label: "Pinned", icon: "pin", sub: "Pinned cards from all boards.", empty: "No pinned cards. Right-click a card and choose Pin to top." },
  { id: "recent", label: "Recently edited", icon: "clock", sub: "Cards edited in the last 7 days, newest first.", empty: "Nothing edited in the last 7 days." },
  { id: "attachments", label: "With attachments", icon: "clip", sub: "Cards with files attached.", empty: "No cards with attachments." },
  { id: "due", label: "Due soon", icon: "calendar", sub: "", empty: "" },
  { id: "trash", label: "Trash", icon: "trash", sub: "", empty: "" }];
const ORG_EMOJI = ["💰", "🏦", "💳", "🔑", "🔒", "🏠", "💼", "✈️", "🎓", "🏥", "🛒", "📁", "⭐", "❤️", "🎮", "📝"];
let orgTagsOpen = false;   // sidebar TAGS: all tags instead of the 5 most used
let orgSearchFrom = null;  // {boardId} while a search is showing: the board to go back to when it is cleared
let orgDragBoard = null;   // id of the board being dragged in the sidebar

const orgN = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const orgSmartMeta = id => ORG_SMART.find(s => s.id === id);
const orgTagName = tag => allTags().find(x => sameTag(x.tag, tag))?.tag || tag; // most-used spelling
const orgAnd = list => list.length < 2 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list.at(-1);
const orgByUpdated = (x, y) => y.c.updated - x.c.updated;
function orgAnnounce(text) { const el = $("#orgLive"); if (!el) return; el.textContent = ""; setTimeout(() => { el.textContent = text; }, 30); }
function orgFocusActive() { document.querySelector("#orgScroll .active")?.focus({ preventScroll: true }); }

/* ---------- views ---------- */
// Switch what the main area shows. v = {type:"board", id?} | {type:"smart", id:"pinned"|"recent"|"attachments"|"due"|"trash"} | {type:"tag", tag}
function setView(v) {
  if (!data) return;
  if (v?.type === "smart" && orgSmartMeta(v.id)) view = { type: "smart", id: v.id };
  else if (v?.type === "tag" && normTag(v.tag)) view = { type: "tag", tag: normTag(v.tag) };
  else { view = { type: "board" }; if (v?.id && data.boards.some(b => b.id === v.id)) boardId = v.id; }
  search = ""; orgSearchFrom = null; const s = $("#search"); if (s) s.value = "";
  renderNav(); renderCards(true);
  const sc = document.querySelector(".scroller"); if (sc) sc.scrollTop = 0;
}
// Cards of a smart list as [{c, b}]: recent → updated desc, due → due date asc, others → updated desc.
function orgSmartCards(id) {
  const all = allCards(), week = Date.now() - 7 * 864e5;
  if (id === "pinned") return all.filter(x => x.c.pinned).sort(orgByUpdated);
  if (id === "recent") return all.filter(x => x.c.updated >= week).sort(orgByUpdated);
  if (id === "attachments") return all.filter(x => x.c.attachments.length).sort(orgByUpdated);
  if (id === "due") return all.filter(x => { const d = dueInfo(x.c.due); return d && (d.overdue || d.soon); }).sort((x, y) => (x.c.due < y.c.due ? -1 : x.c.due > y.c.due ? 1 : orgByUpdated(x, y)));
  return [];
}
const orgTagCards = tag => allCards().filter(x => x.c.tags.some(t => sameTag(t, tag))).sort(orgByUpdated);
// Search: "#ban" words match tags that start with "ban"; the other words match the card's searchable text (never secrets).
function orgParseQuery(q) {
  const tags = [], rest = [];
  for (const w of String(q || "").trim().split(/\s+/)) { if (/^#+[^#\s]/.test(w)) tags.push(w.replace(/^#+/, "").toLowerCase()); else if (w) rest.push(w); }
  const raw = rest.join(" ");
  return { tags, raw, text: raw.toLowerCase() };
}
function orgSearch(q) {
  const { tags, text } = orgParseQuery(q);
  return allCards().filter(({ c, b }) => tags.every(p => c.tags.some(t => t.toLowerCase().startsWith(p))) && (!text || cardText(c, b).toLowerCase().includes(text)));
}
function orgCrumb(q) {
  if (q) return `<b>Search</b>`;
  if (view.type === "smart") return `<b>${esc(orgSmartMeta(view.id).label)}</b>`;
  if (view.type === "tag") return `<b class="pv">#${esc(orgTagName(view.tag))}</b>`;
  const b = board(); return `<b class="pv">${b.emoji ? esc(b.emoji) + " " : ""}${esc(b.name)}</b>`;
}
const orgEmpty = (icon, html, extra = "") => `<div class="empty org-empty">${ico(icon, "org-eicon")}<p>${html}</p>${extra}</div>`;
// What renderCards draws for the current search or view: {head, list:[{c,b}], label (show board names), hl (highlight), empty}
function orgViewModel(q, b) {
  if (q) {
    const list = orgSearch(q), hl = orgParseQuery(q).raw;
    return { list, hl, label: true,
      head: `<div class="head"><div><div class="eyebrow">SEARCH</div><h1>Results</h1></div></div><div class="resultinfo">${orgN(list.length, "card")} matching “${esc(q)}” across all boards</div>`,
      empty: `<div class="empty"><img src="../assets/redactpad-icon.png" alt=""><h2>No matches</h2><p>Nothing found for “${esc(q)}”. Try a different word.</p></div>` };
  }
  if (view.type === "smart") {
    const m = orgSmartMeta(view.id), list = orgSmartCards(view.id), days = S().dueSoonDays;
    const sub = view.id === "due" ? `Overdue cards and cards due in the next ${days} days.` : m.sub;
    return { list, hl: "", label: true,
      head: `<div class="head"><div><div class="eyebrow">SMART LIST</div><h1>${esc(m.label)}</h1><p>${esc(sub)}${list.length ? " · " + orgN(list.length, "card") : ""}</p></div></div>`,
      empty: orgEmpty(m.icon, esc(view.id === "due" ? `Nothing due in the next ${days} days.` : m.empty)) };
  }
  if (view.type === "tag") {
    const tag = orgTagName(view.tag), list = orgTagCards(view.tag);
    return { list, hl: "", label: true,
      head: `<div class="head"><div><div class="eyebrow">TAG</div><h1 class="pv">#${esc(tag)}</h1><p>${list.length ? orgN(list.length, "card") + " from all boards" : "No cards"}</p></div><div class="head-actions"><button class="primary" id="new" title="New card tagged #${esc(tag)} in ${esc(b.name)}">${ico("plus")} New card</button></div></div>`,
      empty: orgEmpty("hash", `No cards tagged <span class="pv">#${esc(tag)}</span>`, `<button class="secondary" id="orgBack">${ico("left")}<span>Back to <span class="pv">${esc(b.name)}</span></span></button>`) };
  }
  return { list: visibleCards(b).map(c => ({ c, b })), hl: "", label: false,
    head: `<div class="head"><div><div class="eyebrow">YOUR BOARD</div><h1 class="pv">${b.emoji ? `<span class="org-hemoji">${esc(b.emoji)}</span>` : ""}${esc(b.name)}</h1>${b.description ? `<p>${esc(b.description)}</p>` : ""}</div><div class="head-actions">${b.cards.length > 1 ? `<select class="select" id="sort" aria-label="Sort cards"><option value="manual">Manual order</option><option value="recent">Recently edited</option><option value="oldest">Oldest edited</option><option value="az">A → Z</option></select>` : ""}<button class="primary" id="new">${ico("plus")} New card</button></div></div>`,
    empty: `<div class="empty"><img src="../assets/redactpad-icon.png" alt=""><h2>This board is ready for your notes</h2><p>Create a card to save details, files, and links.</p><button class="primary" id="emptynew">${ico("plus")} Create a card</button></div>` };
}

/* ---------- tiles ---------- */
// Due badge on a tile: solid chip with an icon, independent of the card color. {html, aria}
function orgDueBadge(due) {
  const d = dueInfo(due); if (!d) return { html: "", aria: "" };
  const chip = (cls, icon, text) => `<span class="badge org-due ${cls}">${ico(icon)}${esc(text)}</span>`;
  if (d.overdue) return { html: chip("overdue", "alert", "Overdue"), aria: "overdue by " + orgN(-d.days, "day") };
  if (!d.days) return { html: chip("soon today", "calendar", "Due today"), aria: "due today" };
  if (d.soon) return { html: chip("soon", "calendar", "Due in " + orgN(d.days, "day")), aria: "due in " + orgN(d.days, "day") };
  return { html: "", aria: "due " + fmtDate(d.date) };
}
function orgTileHTML({ c, b }, i, { q = "", label = false, manual = false, animate = true } = {}) {
  const tpl = Object.hasOwn(TEMPLATES, c.template || "") ? TEMPLATES[c.template] : null, due = orgDueBadge(c.due), n = c.attachments.length;
  const chips = c.tags.slice(0, 2).map(t => `<span class="chip sm pv">#${esc(t)}</span>`).join("") + (c.tags.length > 2 ? `<span class="chip sm">+${c.tags.length - 2}</span>` : "");
  const aria = [c.title || "Untitled card", c.pinned && "pinned", tpl?.label, due.aria, n && orgN(n, "attachment"),
    c.tags.length && (c.tags.length === 1 ? "tag " : "tags ") + orgAnd(c.tags), label && "in " + b.name].filter(Boolean).join(", ");
  return `<button class="card org-tile ${c.pinned ? "pinned" : ""}" draggable="${manual}" data-card="${esc(c.id)}" data-board="${esc(b.id)}" style="background:${esc(c.color)};color:${textOn(c.color)};--i:${animate ? Math.min(i, 24) : 0}" title="Edited ${esc(ago(c.updated))}" aria-label="${esc(aria)}">`
    + `<span class="card-badges" aria-hidden="true"><span class="org-bl"><span class="pinmark org-ic">${c.pinned ? ico("pin") : ""}</span>${tpl ? `<span class="org-ic">${ico(tpl.icon)}</span>` : ""}</span><span class="org-br">${n ? `<span class="org-ic">${ico("clip")}${n}</span>` : ""}${due.html}</span></span>`
    + `<h2 class="pv">${highlight(c.title || "Untitled card", q)}</h2>${label ? `<small class="boardtag pv">${b.emoji ? esc(b.emoji) + " " : ""}${esc(b.name)}</small>` : ""}${chips ? `<span class="org-tchips" aria-hidden="true">${chips}</span>` : ""}</button>`;
}
// Duplicate: a new card with fresh ids that starts with an empty history.
function orgDuplicate(c) {
  const d = clone(c), now = Date.now();
  return Object.assign(d, { id: uid(), title: (c.title || "Untitled card") + " (copy)", pinned: false, created: now, updated: now, history: [], fields: d.fields.map(f => ({ ...f, id: uid() })) });
}

/* ---------- sidebar ---------- */
function orgSmartNavHTML() {
  const count = id => (id === "trash" ? (typeof trashCount === "function" ? trashCount() : data.trash.length) : orgSmartCards(id).length);
  const overdue = allCards().some(x => dueInfo(x.c.due)?.overdue);
  return ORG_SMART.map(s => { const on = view.type === "smart" && view.id === s.id, n = count(s.id);
    return `<button class="org-item ${on ? "active" : ""}" data-smart="${s.id}" ${on ? `aria-current="page"` : ""}>${ico(s.icon)}<span class="org-name">${esc(s.label)}</span><small class="${s.id === "due" && overdue ? "org-over" : ""}">${n || ""}</small></button>`; }).join("");
}
function orgTagNavHTML() {
  const tags = allTags(), active = view.type === "tag" ? view.tag : null;
  if (!tags.length) return `<p class="org-none">Tags you add to cards show up here.</p>`;
  let shown = tags;
  if (!orgTagsOpen && tags.length > 5) {
    const top = new Set([...tags].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, undefined, { sensitivity: "base" })).slice(0, 5));
    shown = tags.filter(t => top.has(t) || (active && sameTag(t.tag, active)));
  }
  return shown.map(t => { const on = !!active && sameTag(t.tag, active);
    return `<button class="org-item ${on ? "active" : ""}" data-tag="${esc(t.tag)}" ${on ? `aria-current="page"` : ""}>${ico("hash")}<span class="org-name pv">${esc(t.tag)}</span><small>${t.count}</small></button>`; }).join("")
    + (tags.length > 5 ? `<button class="org-more" id="orgTagMore" aria-expanded="${orgTagsOpen}">${orgTagsOpen ? "Show fewer" : `Show all (${tags.length})`}</button>` : "");
}
function orgBoardMenu(bd) {
  const i = data.boards.indexOf(bd), last = data.boards.length - 1;
  return [{ label: "Edit board", icon: "edit", run: () => showBoardManager(bd) },
    { label: "Move up", icon: "up", disabled: i <= 0, run: () => orgShiftBoard(bd, -1) },
    { label: "Move down", icon: "down", disabled: i >= last, run: () => orgShiftBoard(bd, 1) },
    "-", { label: "Delete board", icon: "trash", danger: true, run: () => removeBoard(bd) }];
}
// Keyboard alternative to dragging: Move up / Move down from the board menu, announced politely.
function orgShiftBoard(bd, d) {
  const i = data.boards.indexOf(bd), j = i + d; if (i < 0 || j < 0 || j >= data.boards.length) return;
  data.boards.splice(i, 1); data.boards.splice(j, 0, bd);
  persist(); renderNav();
  document.querySelector(`[data-board-menu="${CSS.escape(bd.id)}"]`)?.focus();
  orgAnnounce(`${bd.name} moved ${d < 0 ? "up" : "down"}`);
}
function orgMoveBoard(id, targetId, before) {
  const from = data.boards.findIndex(b => b.id === id); if (from < 0 || id === targetId) return;
  const [moved] = data.boards.splice(from, 1);
  let to = data.boards.findIndex(b => b.id === targetId); if (to < 0) { data.boards.splice(from, 0, moved); return; }
  if (!before) to++;
  data.boards.splice(to, 0, moved);
  persist(); renderNav(); orgAnnounce(`${moved.name} moved`);
}
function orgWireBoardDrag(nav) {
  const scroller = $("#orgScroll"), clear = () => nav.querySelectorAll(".org-drop-before,.org-drop-after,.org-dragging").forEach(x => x.classList.remove("org-drop-before", "org-drop-after", "org-dragging"));
  nav.querySelectorAll("[data-board]").forEach(btn => {
    const row = btn.parentElement;
    btn.ondragstart = e => { orgDragBoard = btn.dataset.board; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", btn.dataset.board); setTimeout(() => row.classList.add("org-dragging"), 0); };
    btn.ondragend = () => { orgDragBoard = null; clear(); };
    row.ondragover = e => {
      if (!orgDragBoard || orgDragBoard === row.dataset.row) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      const r = row.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2;
      nav.querySelectorAll(".org-drop-before,.org-drop-after").forEach(x => { if (x !== row) x.classList.remove("org-drop-before", "org-drop-after"); });
      row.classList.toggle("org-drop-before", before); row.classList.toggle("org-drop-after", !before);
    };
    row.ondragleave = e => { if (!row.contains(e.relatedTarget)) row.classList.remove("org-drop-before", "org-drop-after"); };
    row.ondrop = e => { if (!orgDragBoard) return; e.preventDefault(); const id = orgDragBoard, before = row.classList.contains("org-drop-before"); orgDragBoard = null; clear(); orgMoveBoard(id, row.dataset.row, before); };
  });
  if (scroller) scroller.ondragover = e => { // auto-scroll near the edges of the sidebar's scroll region while dragging a board
    if (!orgDragBoard) return;
    const r = scroller.getBoundingClientRect(), edge = 44;
    if (e.clientY < r.top + edge) scroller.scrollTop -= 14; else if (e.clientY > r.bottom - edge) scroller.scrollTop += 14;
  };
}

/* ---------- board emoji ---------- */
// One emoji (a single grapheme, at most 16 UTF-16 units) → the emoji; "" → ""; anything else → null.
function orgOneEmoji(s) {
  s = String(s ?? "").trim(); if (!s) return "";
  const parts = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)];
  return parts.length === 1 && s.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(s) ? s : null;
}
const orgEmojiField = value => `<label class="dialog-label" for="orgEmojiIn">Emoji</label><div class="org-emojirow"><input type="text" id="orgEmojiIn" class="org-emojiin" maxlength="16" value="${esc(value || "")}" placeholder="None" autocomplete="off" spellcheck="false" aria-describedby="orgEmojiHelp"><button type="button" class="secondary org-emojipick" id="orgEmojiPick" aria-haspopup="true" aria-expanded="false">${ico("smile")} Choose</button><button type="button" class="secondary" id="orgEmojiClear">Clear</button></div><small class="org-help" id="orgEmojiHelp">Optional. One emoji, shown instead of the color dot.</small>`;
// Wires the Emoji field of a board dialog; returns a getter: the emoji, "" or null (invalid: the error is shown and the input focused).
function orgWireEmoji(wrap) {
  const input = wrap.querySelector("#orgEmojiIn"), pick = wrap.querySelector("#orgEmojiPick"), err = wrap.querySelector("#boardErr");
  let pop = null;
  const close = (focus = true) => { if (!pop) return; pop.remove(); pop = null; pick.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", away, true); if (focus) pick.focus(); };
  const away = e => { if (pop && !pop.contains(e.target) && !pick.contains(e.target)) close(false); };
  const open = () => {
    pop = document.createElement("div"); pop.className = "org-emojipop"; pop.setAttribute("role", "group"); pop.setAttribute("aria-label", "Emoji suggestions");
    pop.innerHTML = ORG_EMOJI.map(e => `<button type="button" class="org-emo ${e === input.value.trim() ? "on" : ""}" data-emo="${esc(e)}" aria-pressed="${e === input.value.trim()}">${esc(e)}</button>`).join("");
    wrap.appendChild(pop); // inside the dialog's layer (focus trap, removed with it), but not inside the scrolling dialog
    const r = pick.getBoundingClientRect(), pr = pop.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pr.width - 8)) + "px";
    pop.style.top = (r.bottom + 6 + pr.height > innerHeight - 8 ? Math.max(8, r.top - pr.height - 6) : r.bottom + 6) + "px";
    pick.setAttribute("aria-expanded", "true");
    const btns = [...pop.querySelectorAll("button")];
    btns.forEach((b, i) => {
      b.onclick = () => { input.value = b.dataset.emo; err.textContent = ""; close(); };
      b.onkeydown = e => {
        const j = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + 8, ArrowUp: i - 8, Home: 0, End: btns.length - 1 }[e.key];
        if (j != null) { e.preventDefault(); btns[(j + btns.length) % btns.length].focus(); }
        else if (e.key === "Escape") { if (e.isComposing) return; e.preventDefault(); e.stopPropagation(); close(); }
        else if (e.key === "Tab") { e.preventDefault(); close(); }
      };
    });
    (pop.querySelector(".on") || btns[0]).focus();
    setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
  };
  pick.onclick = () => (pop ? close() : open());
  wrap.querySelector("#orgEmojiClear").onclick = () => { input.value = ""; err.textContent = ""; input.focus(); };
  input.addEventListener("input", () => { err.textContent = ""; });
  return () => {
    const v = orgOneEmoji(input.value);
    if (v == null) { err.textContent = "Use a single emoji, or leave Emoji empty."; input.focus(); input.select(); }
    return v;
  };
}

/* ---------- due dates ---------- */
// A bank card / ID whose due date is its expiry shows "Expires …" instead of "Due …".
function orgIsExpiry(c) {
  const f = k => c.fields.find(x => x.key === k)?.value || "";
  if (c.template === "card") { const m = /^(\d{4})-(\d{2})$/.exec(f("expiry")); return !!m && c.due === dayKey(new Date(+m[1], +m[2], 0)); }
  if (c.template === "id") return !!c.due && f("expires") === c.due;
  return false;
}
// View pill: "Due Mar 12, 2027 · in 99 days" / "Due today" / "Overdue by 1 day" → {cls, text} or null.
function orgDueText(c) {
  const d = dueInfo(c.due); if (!d) return null;
  const exp = orgIsExpiry(c);
  if (d.overdue) return { cls: "overdue", text: exp ? `Expired ${orgN(-d.days, "day")} ago` : `Overdue by ${orgN(-d.days, "day")}` };
  if (!d.days) return { cls: "soon", text: exp ? "Expires today" : "Due today" };
  return { cls: d.soon ? "soon" : "", text: `${exp ? "Expires" : "Due"} ${fmtDate(d.date)} · in ${orgN(d.days, "day")}` };
}
// After unlock, at most once per calendar day per vault: "1 card is overdue" / "3 cards are due soon" / "3 cards are due soon or overdue" [View].
function dueSoonToast() {
  if (!data || S().dueToastDay === dayKey()) return;
  let over = 0, soon = 0;
  for (const { c } of allCards()) { const d = dueInfo(c.due); if (d?.overdue) over++; else if (d?.soon) soon++; }
  const n = over + soon; if (!n) return;
  const text = `${n} ${n === 1 ? "card is" : "cards are"} ${over && soon ? "due soon or overdue" : over ? "overdue" : "due soon"}`;
  data.settings.dueToastDay = dayKey(); save({ quiet: true });
  // View with a panel or dialog open closes it the normal way first (a dirty card asks); the view switches only if it closed
  toast(text, "info", { action: { label: "View", run: async () => {
    if (layers.length) { await layers.at(-1).dismiss(); if (layers.length || !data) return; }
    setView({ type: "smart", id: "due" }); orgFocusActive();
  } } });
}

/* ---------- card panel: #info ---------- */
// Card panel: the #info row in both modes — view: due pill + tag chips; edit: Due date input + Clear and the Tags input.
function wireCardInfo(ctx) {
  const el = ctx.q("#info"); if (!el) return;
  if (ctx.isNew && view.type === "smart") orgCreatedToast(ctx);
  if (ctx.viewOnly) orgInfoView(ctx, el); else orgInfoEdit(ctx, el);
}
// Ctrl+N from a smart list creates the card in boardId, which the list may not show: say where it went (core skips "Card created").
function orgCreatedToast(ctx) {
  const id = editing.id; ctx.quietCreate = true;
  ctx.onClose(() => {
    const b = data?.boards.find(x => x.cards.some(c => c.id === id)); if (!b || saveFailed) return;
    toast(`Card created in ${b.name}`, "ok", { action: { label: "Show", run: () => { setView({ type: "board", id: b.id }); focusTile(id); } } });
  });
}
function orgInfoView(ctx, el) {
  const due = orgDueText(editing);
  el.innerHTML = (due ? `<span class="badge org-pill ${due.cls}" title="Due date: ${esc(fmtDate(editing.due))}">${ico("calendar")}${esc(due.text)}</span>` : "")
    + editing.tags.map(t => `<button type="button" class="chip sm org-tagchip" data-tag="${esc(t)}" title="Show all cards tagged #${esc(t)}"><span class="pv">#${esc(t)}</span></button>`).join("");
  el.querySelectorAll("[data-tag]").forEach(b => b.onclick = () => { const tag = b.dataset.tag; ctx.close(); setView({ type: "tag", tag }); orgFocusActive(); });
}
function orgInfoEdit(ctx, el) {
  el.innerHTML = `<div class="org-info">
    <div class="org-f org-duef"><label for="orgDue">Due date</label><div class="org-row"><input type="date" id="orgDue" class="org-date" value="${esc(editing.due)}" max="9999-12-31" aria-describedby="orgDueHelp orgDueHint"><button type="button" class="icon-btn org-clear" id="orgDueClear" aria-label="Clear due date" title="Clear due date">${ico("x")}</button></div><small class="org-help"><span id="orgDueHelp">For reminders and expiry dates</span><span class="org-duehint" id="orgDueHint"></span></small></div>
    <div class="org-f org-tagf"><label for="orgTagIn">Tags</label><div class="org-tagbox" id="orgTagBox"><span class="org-chips" id="orgChips"></span><input id="orgTagIn" class="org-tagin" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="orgSug" aria-describedby="orgTagHelp" autocomplete="off" spellcheck="false" maxlength="40" placeholder="Add a tag…"></div><small class="org-help" id="orgTagHelp">Press Enter or comma to add a tag.</small></div>
  </div>`;
  const q = s => el.querySelector(s), due = q("#orgDue"), clearBtn = q("#orgDueClear"), hint = q("#orgDueHint"), input = q("#orgTagIn"), chipsEl = q("#orgChips");
  // due date
  const drawDue = () => {
    const d = dueInfo(editing.due), t = !d ? null : d.overdue ? { cls: "overdue", text: `Overdue by ${orgN(-d.days, "day")}` } : !d.days ? { cls: "soon", text: "Due today" } : { cls: d.soon ? "soon" : "", text: `in ${orgN(d.days, "day")}` };
    hint.textContent = t ? " · " + t.text : ""; hint.className = "org-duehint " + (t?.cls || "");
    clearBtn.disabled = !editing.due;
  };
  const setDue = () => { const v = validDue(due.value) ? due.value : ""; if (v === editing.due) return drawDue(); editing.due = v; drawDue(); ctx.changed(); };
  due.addEventListener("input", setDue); due.addEventListener("change", setDue);
  clearBtn.onclick = () => { due.value = ""; setDue(); due.focus(); };
  // tags
  let shown = "";
  const drawChips = () => {
    shown = JSON.stringify(editing.tags);
    chipsEl.innerHTML = editing.tags.map((t, i) => `<span class="chip sm org-tchip" data-i="${i}"><span class="pv">#${esc(t)}</span><button type="button" class="org-tx" data-rm="${i}" aria-label="Remove tag ${esc(t)}" title="Remove">${ico("x")}</button></span>`).join("");
    chipsEl.querySelectorAll("[data-rm]").forEach(b => b.onclick = e => { e.stopPropagation(); editing.tags.splice(+b.dataset.rm, 1); drawChips(); ctx.changed(); input.focus(); });
  };
  const add = raw => {
    let t = normTag(raw); if (!t) return false;
    const known = allTags().find(x => sameTag(x.tag, t)); if (known) t = known.tag; // the spelling already used in the vault
    const dup = editing.tags.findIndex(x => sameTag(x, t));
    if (dup >= 0) { const c = chipsEl.querySelector(`[data-i="${dup}"]`); c?.classList.remove("org-flash"); void c?.offsetWidth; c?.classList.add("org-flash"); return false; }
    if (editing.tags.length >= 20) { toast("A card can have up to 20 tags.", "error"); return false; }
    editing.tags = [...editing.tags, t]; drawChips(); ctx.changed(); return true;
  };
  const sug = orgSuggest(ctx, input, t => { add(t); input.value = ""; sug.close(); input.focus(); });
  const commit = () => { if (input.value.trim()) add(input.value); input.value = ""; sug.close(); };
  input.addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { commit(); return; } // the core shortcut then saves the card
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sug.move(e.key === "ArrowDown" ? 1 : -1); }
    else if (e.key === "Enter") { e.preventDefault(); if (!sug.pick()) commit(); }
    else if (e.key === ",") { e.preventDefault(); commit(); }
    else if (e.key === "Escape") { if (sug.isOpen() || input.value) { e.preventDefault(); e.stopPropagation(); if (sug.isOpen()) sug.close(); else input.value = ""; } }
    else if (e.key === "Backspace" && !input.value && editing.tags.length) { e.preventDefault(); editing.tags.pop(); drawChips(); ctx.changed(); }
  });
  input.addEventListener("input", () => {
    let v = input.value;
    if (v.includes(",")) { const parts = v.split(","); parts.slice(0, -1).forEach(add); v = parts.at(-1); input.value = v; }
    if (/\s/.test(v)) { const at = input.selectionStart; input.value = v.replace(/\s/g, "-"); try { input.setSelectionRange(at, at); } catch { /* ignore */ } }
    sug.update();
  });
  input.addEventListener("paste", e => { // a pasted list becomes several tags (spaces inside a tag become hyphens)
    const text = e.clipboardData?.getData("text") || ""; if (!/[,\n;]/.test(text)) return;
    e.preventDefault(); text.split(/[,\n;]+/).forEach(add); input.value = ""; sug.update();
  });
  input.addEventListener("blur", e => { if (!sug.contains(e.relatedTarget)) commit(); });
  q("#orgTagBox").addEventListener("mousedown", e => { if (e.target === e.currentTarget || e.target === chipsEl) { e.preventDefault(); input.focus(); } });
  drawDue(); drawChips();
  // patch only our slot, only when the shown value differs, never the focused element (C1's due auto-fill lands here)
  ctx.onChange(() => {
    if (editing.due !== due.value && document.activeElement !== due) due.value = editing.due;
    drawDue();
    if (JSON.stringify(editing.tags) !== shown) drawChips();
  });
}
// Tag suggestions from allTags(): a fixed-position listbox (z 10000) inside the panel's layer, never inside the scrolling .panelbody.
function orgSuggest(ctx, input, onPick) {
  const list = document.createElement("ul"); list.className = "org-sug hidden"; list.id = "orgSug"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Tag suggestions");
  ctx.wrap.appendChild(list);
  let items = [], cur = -1;
  const place = () => { const r = input.getBoundingClientRect(); list.style.left = Math.max(8, Math.min(r.left - 6, innerWidth - 268)) + "px"; list.style.top = (r.bottom + 6) + "px"; };
  const draw = () => {
    list.innerHTML = items.map((t, i) => `<li role="option" id="orgSug-${i}" class="${i === cur ? "cur" : ""}" aria-selected="${i === cur}" data-i="${i}"><span class="pv">#${esc(t.tag)}</span><small>${orgN(t.count, "card")}</small></li>`).join("");
    if (cur >= 0) input.setAttribute("aria-activedescendant", "orgSug-" + cur); else input.removeAttribute("aria-activedescendant");
    list.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
  };
  const api = {
    isOpen: () => !list.classList.contains("hidden"),
    contains: n => !!n && list.contains(n),
    close() { list.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); cur = -1; },
    update(force = false) {
      const v = normTag(input.value).toLowerCase();
      if (!v && !force) return api.close();
      const have = new Set(editing.tags.map(t => t.toLowerCase())), all = allTags().filter(t => !have.has(t.tag.toLowerCase()));
      items = [...all.filter(t => t.tag.toLowerCase().startsWith(v)), ...all.filter(t => v && !t.tag.toLowerCase().startsWith(v) && t.tag.toLowerCase().includes(v))].slice(0, 8);
      if (!items.length) return api.close();
      cur = -1; draw(); place(); list.classList.remove("hidden"); input.setAttribute("aria-expanded", "true");
    },
    move(d) {
      if (!api.isOpen()) { api.update(true); if (!api.isOpen()) return; }
      cur = cur < 0 ? (d > 0 ? 0 : items.length - 1) : (cur + d + items.length) % items.length; draw();
    },
    pick() { if (!api.isOpen() || cur < 0) return false; onPick(items[cur].tag); return true; }
  };
  list.addEventListener("mousedown", e => e.preventDefault()); // keep focus in the input
  list.addEventListener("click", e => { const li = e.target.closest("[data-i]"); if (li) onPick(items[+li.dataset.i].tag); });
  const pb = ctx.q("#pbody"), reposition = () => { if (api.isOpen()) place(); };
  pb?.addEventListener("scroll", reposition, { passive: true }); addEventListener("resize", reposition);
  ctx.onClose(() => { list.remove(); pb?.removeEventListener("scroll", reposition); removeEventListener("resize", reposition); });
  return api;
}

/* ---------- Ctrl+K quick switcher ---------- */
// Rank a name against a lowercase query: 4 exact, 3 prefix, 2 word start, 1 substring, 0 subsequence, -1 no match.
function orgRank(name, q) {
  const n = String(name || "").toLowerCase();
  if (n === q) return 4;
  if (n.startsWith(q)) return 3;
  if (new RegExp("(^|[^\\p{L}\\p{N}])" + escRe(q), "u").test(n)) return 2;
  if (n.includes(q)) return 1;
  const want = [...q]; let i = 0;
  for (const ch of n) { if (ch === want[i]) i++; if (i === want.length) return 0; }
  return -1;
}
// Results: [{kind, label, sub, icon, pv, run}] — cards (titles only, never field values), boards, tags, smart lists; max 50.
function orgSwitchResults(query) {
  const raw = query.trim().toLowerCase(), tagOnly = raw.startsWith("#"), q = raw.replace(/^#+/, "");
  const cards = allCards();
  if (!raw) return cards.sort(orgByUpdated).slice(0, 8).map(orgCardResult); // empty query: 8 recent cards
  const out = [], push = (it, name, updated) => { const r = q ? orgRank(name, q) : 0; if (r >= 0) out.push({ ...it, r, updated }); };
  const latest = list => list.reduce((m, x) => Math.max(m, x.c.updated), 0);
  if (!tagOnly) {
    for (const x of cards) push(orgCardResult(x), x.c.title || "Untitled card", x.c.updated);
    for (const b of data.boards) push({ kind: "Board", label: (b.emoji ? b.emoji + " " : "") + b.name, sub: orgN(b.cards.length, "card"), icon: "folder", pv: true, run: () => { setView({ type: "board", id: b.id }); orgFocusActive(); } }, b.name, latest(b.cards.map(c => ({ c }))));
    for (const s of ORG_SMART) push({ kind: "Smart list", label: s.label, sub: s.id === "trash" ? "Deleted cards and boards" : "From all boards", icon: s.icon, pv: false, run: () => { setView({ type: "smart", id: s.id }); orgFocusActive(); } }, s.label, Number.MAX_SAFE_INTEGER);
  }
  for (const t of allTags()) push({ kind: "Tag", label: "#" + t.tag, sub: orgN(t.count, "card"), icon: "hash", pv: true, run: () => { setView({ type: "tag", tag: t.tag }); orgFocusActive(); } }, t.tag, latest(orgTagCards(t.tag)));
  return out.sort((a, b) => b.r - a.r || b.updated - a.updated).slice(0, 50);
}
function orgCardResult({ c, b }) {
  const tpl = Object.hasOwn(TEMPLATES, c.template || "") ? TEMPLATES[c.template] : null;
  return { kind: "Card", label: c.title || "Untitled card", sub: (b.emoji ? b.emoji + " " : "") + b.name + (tpl ? " · " + tpl.label : ""), icon: tpl?.icon || "note", pv: true, run: () => orgOpenCard(c, b) };
}
// Open a card picked in Ctrl+K: a board view follows it to its board; smart/tag views and search stay as they are.
function orgOpenCard(c, b) {
  if (!data.boards.includes(b) || !b.cards.includes(c)) return;
  if (view.type === "board" && !search.trim() && boardId !== b.id) setView({ type: "board", id: b.id });
  boardId = b.id;
  openCard(c.id, true);
}
// Ctrl+K (no dialog open): jump to a card, board, tag or smart list. ARIA combobox with a listbox of options.
function openSwitcher() {
  if (!data || layers.length) return;
  const wrap = document.createElement("div"); wrap.className = "modal center org-k";
  wrap.innerHTML = `<section class="dialog org-kdlg" role="dialog" aria-modal="true" aria-label="Quick switcher">
    <div class="org-kin">${ico("search")}<input id="orgKIn" type="text" role="combobox" aria-expanded="true" aria-controls="orgKList" aria-autocomplete="list" aria-label="Jump to a card, board or tag" placeholder="Jump to a card, board or tag…" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>
    <ul id="orgKList" class="org-klist" role="listbox" aria-label="Results"></ul>
    <p class="org-kempty hidden" id="orgKEmpty">No cards or boards match.</p>
    <div class="org-sr" id="orgKCount" aria-live="polite"></div>
  </section>`;
  openLayer(wrap);
  wrap.addEventListener("mousedown", e => { if (e.target === wrap) closeLayer(wrap); });
  const input = wrap.querySelector("#orgKIn"), list = wrap.querySelector("#orgKList"), empty = wrap.querySelector("#orgKEmpty"), count = wrap.querySelector("#orgKCount");
  let items = [], cur = 0, timer = 0;
  const select = (i, scroll = true) => {
    cur = i;
    list.querySelectorAll("[role=option]").forEach((li, k) => { li.setAttribute("aria-selected", k === cur); li.classList.toggle("cur", k === cur); });
    if (items.length) input.setAttribute("aria-activedescendant", "orgK-" + cur); else input.removeAttribute("aria-activedescendant");
    if (scroll) list.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
  };
  const draw = () => {
    items = orgSwitchResults(input.value);
    list.innerHTML = items.map((it, i) => `<li role="option" id="orgK-${i}" class="org-kopt" data-i="${i}" aria-selected="false">${ico(it.icon)}<span class="org-kmain"><span class="org-klabel ${it.pv ? "pv" : ""}">${esc(it.label)}</span><small class="${it.kind === "Card" ? "pv" : ""}">${esc(it.sub)}</small></span><span class="org-kkind">${esc(it.kind)}</span></li>`).join("");
    empty.classList.toggle("hidden", !!items.length); list.classList.toggle("hidden", !items.length);
    input.setAttribute("aria-expanded", items.length ? "true" : "false");
    select(0);
    clearTimeout(timer); const n = items.length;
    timer = setTimeout(() => { count.textContent = n ? orgN(n, "result") : "No cards or boards match."; }, 250);
  };
  const go = i => { const it = items[i]; if (!it) return; clearTimeout(timer); closeLayer(wrap); it.run(); };
  input.addEventListener("input", draw);
  input.addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (items.length) select((cur + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); if (items.length) select(Math.max(0, Math.min(items.length - 1, cur + (e.key === "PageDown" ? 8 : -8)))); }
    else if (e.key === "Enter") { e.preventDefault(); go(cur); }
  });
  list.addEventListener("mousedown", e => e.preventDefault()); // focus stays in the input
  list.addEventListener("click", e => { const li = e.target.closest("[data-i]"); if (li) go(+li.dataset.i); });
  list.addEventListener("mousemove", e => { const li = e.target.closest("[data-i]"); if (li && +li.dataset.i !== cur) select(+li.dataset.i, false); });
  draw(); input.focus();
}
