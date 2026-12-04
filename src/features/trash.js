/* RedactPad 2.0 — trash and undo (Track O2). Deleting a card or board moves it to data.trash (30 days) with an Undo toast.
   Also owns in renderer.js: deleteCard, removeBoard. Restoring a daily backup lives here too (Settings → Daily backups → Restore…). */

const TRASH_DAYS = 30;
// Items moved to Trash in this session, newest last, for Undo / Ctrl+Z ({e: epoch, list: [{id, t: toast, placeholder}]}).
let trashSession = { e: -1, list: [] };

const trashPlural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const trashKnown = t => t?.kind === "card" || t?.kind === "board"; // other kinds belong to a newer version: kept, never shown
const trashTitle = t => (t.kind === "board" ? t.board.name : t.card.title.trim()) || (t.kind === "board" ? "Untitled board" : "Untitled card");
function trashAgo(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return trashPlural(m, "minute") + " ago";
  if (m < 1440) return trashPlural(Math.floor(m / 60), "hour") + " ago";
  return trashPlural(Math.floor(m / 1440), "day") + " ago";
}
function trashLeft(t) {
  const ms = t + TRASH_DAYS * 864e5 - Date.now();
  return ms < 864e5 ? "less than a day left" : trashPlural(Math.ceil(ms / 864e5), "day") + " left";
}
// "Dec 1" (with the year only when it isn't this year)
const trashDay = v => { const d = toDate(v); return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }); };

// Remove trash items older than 30 days (after unlock and hourly while unlocked); saves if anything was removed.
function purgeTrash() {
  if (!data) return 0;
  const cut = Date.now() - TRASH_DAYS * 864e5, before = data.trash.length;
  data.trash = data.trash.filter(t => !trashKnown(t) || !(t.deletedAt < cut));
  const n = before - data.trash.length;
  if (n) { save({ quiet: true }); if ($("#nav")) renderNav(); }
  if (trashShown()) renderTrashView($("#content")); // also refreshes "N days left"
  return n;
}
// Number of items in the trash (sidebar count).
const trashCount = () => (data ? data.trash.filter(trashKnown).length : 0);
const trashShown = () => !!data && view?.type === "smart" && view.id === "trash" && !search.trim() && !!$("#content");

/* ---------- moving to Trash ---------- */
// Drafts (data.drafts) matching fn leave data.drafts and travel with the TrashItem.
function trashTakeDrafts(fn) {
  const out = [];
  for (const [key, d] of Object.entries(data.drafts || {})) if (fn(d, key)) { out.push(d); delete data.drafts[key]; }
  return out;
}
const trashVersion = c => clone({ at: c.updated || Date.now(), title: c.title, body: c.body, color: c.color, template: c.template, fields: c.fields, tags: c.tags, due: c.due, attachments: c.attachments });
const trashSame = (a, b) => JSON.stringify(trashVersion({ ...a, updated: 1 })) === JSON.stringify(trashVersion({ ...b, updated: 1 }));
// The id of the tile to focus after `id` disappears: the next tile, else the previous one.
function trashNeighbor(id) {
  const ids = [...document.querySelectorAll("#cards .card[data-card]")].map(t => t.dataset.card), i = ids.indexOf(id);
  return i < 0 ? null : ids[i + 1] ?? ids[i - 1] ?? null;
}
function trashFocusAfterDelete(next) {
  const go = () => focusTile(next) || ($("#new") || $("#emptynew"))?.focus({ preventScroll: true });
  go(); // and again once a closing card panel has handed focus back
  setTimeout(() => { if (data && !layers.length && (!document.activeElement || document.activeElement === document.body)) go(); }, 0);
}
function trashAdded(item, text, placeholder = "") {
  if (trashSession.e !== epoch) trashSession = { e: epoch, list: [] };
  const entry = { id: item.id, placeholder };
  entry.t = toast(text, "ok", { action: { label: `Undo (${MOD}+Z)`, run: () => trashUndo(entry) } });
  trashSession.list.push(entry);
  save();
}

/* ---------- restoring ---------- */
function trashIdsInUse() {
  const ids = new Set();
  for (const b of data.boards) { ids.add(b.id); for (const c of b.cards) ids.add(c.id); }
  return ids;
}
// Put a restored item's drafts back (under the card's new id if it had to change).
function trashPutDrafts(drafts, idMap) {
  for (const d of drafts || []) {
    const id = idMap.get(d.cardId) || d.cardId, key = d.key.startsWith("new:") ? d.key : idMap.get(d.key) || d.key;
    data.drafts[key] = { ...d, key, cardId: id };
  }
}
// Restore a trash item (Undo, Ctrl+Z or the Trash view). Returns {board, card?} or null.
function trashRestore(id) {
  if (!data) return null;
  const i = data.trash.findIndex(x => x.id === id); if (i < 0 || !trashKnown(data.trash[i])) return null;
  const item = data.trash[i], used = trashIdsInUse(), idMap = new Map();
  const fresh = x => { if (used.has(x.id)) { const n = uid(); idMap.set(x.id, n); x.id = n; } used.add(x.id); return x; };
  data.trash.splice(i, 1);
  let out;
  if (item.kind === "card") {
    let bd = data.boards.find(b => b.id === item.boardId);
    const away = !bd; if (away) bd = board(); // its board is gone: the top of the current board
    const card = fresh(item.card);
    bd.cards.splice(away ? 0 : Math.min(item.index, bd.cards.length), 0, card);
    trashPutDrafts(item.drafts, idMap);
    toast(away ? `Restored to ${bd.name}` : "Card restored");
    out = { board: bd, card };
  } else {
    const bd = fresh(item.board); bd.cards.forEach(fresh);
    data.boards.splice(Math.min(item.index, data.boards.length), 0, bd);
    trashPutDrafts(item.drafts, idMap);
    toast("Board restored");
    out = { board: bd };
  }
  save();
  return out;
}
// Undo from the toast or Ctrl+Z: restore, show it where it was and focus it.
function trashUndo(entry) {
  if (!data || trashSession.e !== epoch) return false;
  trashSession.list = trashSession.list.filter(x => x !== entry);
  entry.t?.dismiss();
  const r = trashRestore(entry.id); if (!r) return false;
  if (entry.placeholder) { // deleting the last board left an empty "My board": drop it again if it's still untouched
    const p = data.boards.find(b => b.id === entry.placeholder);
    if (p && !p.cards.length && data.boards.length > 1) { data.boards = data.boards.filter(b => b !== p); if (boardId === p.id) boardId = r.board.id; }
  }
  if (trashShown()) { renderNav(); renderTrashView($("#content")); return true; }
  if (view.type === "board" || !r.card) { view = { type: "board" }; boardId = r.board.id; }
  renderNav(); renderCards(false);
  if (layers.length) return true; // Undo clicked with a panel or dialog open: re-render behind it, focus stays in it
  if (r.card) focusTile(r.card.id);
  else document.querySelector(`.sidebar [data-board="${CSS.escape(r.board.id)}"]`)?.focus({ preventScroll: true });
  return true;
}
// Ctrl+Z on the main screen (not typing, no dialog open): restore the most recent item moved to Trash in this session.
function undoLastDelete() {
  if (!data || trashSession.e !== epoch) return false;
  while (trashSession.list.length) {
    const entry = trashSession.list.at(-1);
    if (data.trash.some(x => x.id === entry.id)) return trashUndo(entry);
    trashSession.list.pop(); // restored or deleted forever meanwhile
  }
  return false;
}

/* ---------- Trash view ---------- */
// Render the Trash view into the content element (the main area) — called by renderCards when view is {type:"smart", id:"trash"}.
function renderTrashView(content) {
  if (!content || !data) return;
  const again = !!content.querySelector(".trash-view"); // re-render after Restore / Delete forever: no entrance animation
  const f = document.activeElement, keep = again && content.contains(f) ? { id: f.closest("[data-trash]")?.dataset.trash, cls: [...f.classList].find(c => /^trash-[a-z]+$/.test(c)), el: f.id } : null;
  const items = data.trash.filter(trashKnown).sort((a, b) => b.deletedAt - a.deletedAt);
  const row = t => {
    const title = trashTitle(t), b = t.board;
    const icon = t.kind === "board" ? (b.emoji ? `<span class="trash-emoji" aria-hidden="true">${esc(b.emoji)}</span>` : ico("folder")) : ico(templateIcon(t.card.template) || "note");
    const from = t.kind === "board" ? `<span>Board</span> · <span>${trashPlural(b.cards.length, "card")}</span>` : `<span>from <span class="pv">${esc(t.boardName || "a deleted board")}</span></span>`;
    return `<div class="list-row trash-item" role="group" aria-label="${esc(title)}" data-trash="${esc(t.id)}">
      <span class="trash-icon">${icon}</span>
      <span class="list-main"><b class="trash-title pv">${esc(title)}</b><small class="trash-line"><span>Deleted ${esc(trashAgo(t.deletedAt))}</span> · ${from} · <span>${esc(trashLeft(t.deletedAt))}</span></small></span>
      <span class="trash-actions"><button type="button" class="secondary trash-restore">${ico("undo")} Restore</button><button type="button" class="danger trash-forever">${ico("trash")} Delete forever</button></span></div>`;
  };
  content.innerHTML = `<div class="${again ? "" : "view "}trash-view">
    <div class="head"><div><div class="eyebrow">SMART LIST</div><h1 tabindex="-1" id="trashHead">Trash</h1><p>Items in Trash are deleted forever after 30 days.</p></div>
      <div class="head-actions"><button type="button" class="secondary" id="trashEmpty" ${items.length ? "" : "disabled"}>${ico("trash")} Empty trash</button></div></div>
    ${items.length ? `<div class="trash-list">${items.map(row).join("")}</div>`
      : `<div class="empty trash-none"><span class="trash-none-icon">${ico("trash")}</span><h2>Trash is empty</h2><p>Deleted cards and boards stay here for 30 days.</p></div>`}</div>`;
  if (keep) (keep.id && keep.cls ? content.querySelector(`[data-trash="${CSS.escape(keep.id)}"] .${keep.cls}`) : keep.el ? content.querySelector("#" + CSS.escape(keep.el)) : null)?.focus({ preventScroll: true }); // the hourly refresh keeps your place
  const focusAfter = nextId => {
    const el = nextId && content.querySelector(`[data-trash="${CSS.escape(nextId)}"] .trash-restore`);
    (el || content.querySelector("#trashHead"))?.focus({ preventScroll: !el });
  };
  const neighbor = id => { const i = items.findIndex(t => t.id === id); return (items[i + 1] || items[i - 1])?.id || null; };
  const refresh = nextId => { renderNav(); renderTrashView(content); focusAfter(nextId); };
  content.querySelectorAll("[data-trash]").forEach(el => {
    const id = el.dataset.trash;
    el.querySelector(".trash-restore").onclick = () => { const next = neighbor(id); if (trashRestore(id)) refresh(next); };
    el.querySelector(".trash-forever").onclick = async () => {
      const t = data.trash.find(x => x.id === id); if (!t) return;
      const e = epoch, next = neighbor(id);
      if (!await askToConfirm({ title: `Delete “${trashTitle(t)}” forever?`, text: "This can't be undone. Daily backups may keep a copy for up to 7 days.", confirmLabel: "Delete forever" })) { el.querySelector(".trash-forever")?.focus(); return; }
      if (!live(e)) return;
      data.trash = data.trash.filter(x => x.id !== id);
      save(); toast(t.kind === "board" ? "Board deleted forever" : "Card deleted forever");
      if (trashShown()) refresh(next);
    };
  });
  const empty = content.querySelector("#trashEmpty");
  empty.onclick = async () => {
    const n = trashCount(), e = epoch; if (!n) return;
    if (!await askToConfirm({ title: "Empty trash?", text: `Delete ${n === 1 ? "the item" : `all ${n} items`} in Trash forever? Daily backups may keep a copy for up to 7 days.`, confirmLabel: "Empty trash" })) { if (empty.isConnected) empty.focus(); return; }
    if (!live(e)) return;
    data.trash = data.trash.filter(t => !trashKnown(t));
    save(); toast("Trash emptied");
    if (trashShown()) refresh(null);
  };
}

/* ---------- restore a daily backup (F6) ---------- */
// Settings → Daily backups → Restore…: list the backups and restore one (after a confirm; password prompt if needsPassword).
async function showRestoreBackups() {
  if (!data) return;
  const e = epoch;
  const r = await window.atlas.listBackups();
  if (!live(e)) return;
  if (!r?.ok) { toast(r?.error || "Could not list the daily backups.", "error"); return; }
  const list = (Array.isArray(r.backups) ? r.backups : []).filter(b => b && typeof b.name === "string")
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const dayOf = b => (validDue(b.date) ? b.date : b.savedAt || Date.now());
  const label = b => {
    const d = toDate(dayOf(b)), k = dayKey(d);
    return k === dayKey() ? "Today" : k === dayKey(new Date(Date.now() - 864e5)) ? "Yesterday" : d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  };
  const rows = list.map((b, i) => `<label class="list-row trash-bk"><input type="radio" name="trashBk" value="${i}" ${i ? "" : "checked"}><span class="list-main"><b>${esc(label(b))}${b.kind === "before-restore" ? ` <span class="badge">Before a restore</span>` : ""}</b><small>${esc(trashBkLine(b, /^(Today|Yesterday)$/.test(label(b)) ? trashDay(dayOf(b)) : ""))}</small></span></label>`).join("");
  const wrap = modal(`<h2 id="trashBkT">Restore a daily backup</h2>${list.length
    ? `<p>Restoring replaces all your current notes with the backup. Your current notes are saved as a backup first.</p><div class="trash-bks" role="radiogroup" aria-labelledby="trashBkT">${rows}</div><div class="dialog-error" id="trashBkErr" role="alert"></div><div class="dialog-actions"><button type="button" class="secondary" id="trashBkCancel">Cancel</button><button type="button" class="primary" id="trashBkGo">${ico("history")} Restore this backup</button></div>`
    : `<p>There are no daily backups yet. RedactPad keeps one for each day you use it, starting with your next save.</p><div class="dialog-actions"><button type="button" class="primary" id="trashBkCancel">OK</button></div>`}`, { dialogCls: "trash-bk-dialog", wide: true, dismiss: () => { if (!wrap.restoring) closeLayer(wrap); } }); // Esc / backdrop do nothing while restoring
  wrap.querySelector(".dialog").setAttribute("aria-labelledby", "trashBkT");
  wrap.querySelector("#trashBkCancel").onclick = () => closeLayer(wrap);
  if (!list.length) return;
  wrap.querySelector("input[name=trashBk]:checked")?.focus();
  const err = t => { const x = wrap.querySelector("#trashBkErr"); if (x) x.textContent = t; };
  wrap.querySelector("#trashBkGo").onclick = async () => {
    const b = list[+wrap.querySelector("input[name=trashBk]:checked").value], day = trashDay(dayOf(b));
    if (!await askToConfirm({ title: "Restore this backup?", text: `Replace your current notes with the backup from ${day}? Your current notes are saved as a backup first.`, confirmLabel: "Restore", danger: false })) return;
    if (!live(e) || !wrap.isConnected) return;
    trashRunRestore(wrap, b, day, e, null, err);
  };
}
// "Dec 3 · saved 17:42 · 47 KB" (the date only when the row title is Today / Yesterday)
const trashBkLine = (b, day) => { const s = [day, b.savedAt ? "saved " + hhmm(b.savedAt) : "", b.size ? bytes(b.size) : ""].filter(Boolean).join(" · "); return s.charAt(0).toUpperCase() + s.slice(1); };
// restoreBackup(name, pw?) with progress; asks for the old password when the backup was made before a password change.
async function trashRunRestore(wrap, b, day, e, pw, err) {
  const btn = wrap.querySelector("#trashBkGo"), cancel = wrap.querySelector("#trashBkCancel"), idle = btn.innerHTML;
  btn.disabled = cancel.disabled = true; btn.innerHTML = `<span class="spinner"></span> Restoring…`; err("");
  const stop = watchProgress("restore", p => { if (btn.isConnected && btn.disabled) btn.innerHTML = `<span class="spinner"></span> Restoring… ${pct(p)}%`; });
  let r, settled = false;
  // save() holds requests while `restoring`; once `data` is the backup they are dropped (they were of the old notes), else they run
  const settle = applied => { if (settled) return; settled = true; restoring = false; restoreSettled(applied); };
  wrap.restoring = restoring = true;
  try {
    try { r = await window.atlas.restoreBackup(b.name, pw ?? undefined); } finally { stop(); wrap.restoring = false; }
    if (!live(e)) return; // locked meanwhile: the vault on disk is main's business now
    const shown = wrap.isConnected; // main may have restored already: the result is applied even if the dialog is gone
    btn.disabled = cancel.disabled = false; btn.innerHTML = idle;
    if (r?.needsPassword) { // check before ok: the mock answers {ok:true, needsPassword:true}, main {ok:false, needsPassword:true}
      if (!shown) return; // nothing was restored
      if (pw != null) { err("That password didn't open this backup."); wrap.querySelector("#trashBkPw")?.select(); return; }
      trashAskOldPassword(wrap, b, day, e, err); return;
    }
    if (!r?.ok || !obj(r.data)) { if (shown) { err(r?.error || "Could not restore this backup."); wrap.querySelector("#trashBkPw")?.select(); } else toast(r?.error || "Could not restore this backup.", "error"); return; }
    if (shown) closeLayer(wrap);
    const keep = view;
    data = normalize(r.data); settle(true);
    trashSession = { e: epoch, list: [] };
    missingAtts = new Set(Array.isArray(r.missing) ? r.missing : []);
    if (missingAtts.size) { const n = missingAtts.size; showBanner("missing", { kind: "warn", dismissible: true, text: `${n} attachment${n === 1 ? " is missing. It should" : "s are missing. They should"} be in the folder “${storeName || "files"}” next to your vault.` }); }
    else hideBanner("missing");
    board(); // boardId stays when that board exists in the backup, else the first board
    view = keep.type === "tag" || keep.type === "smart" ? keep : { type: "board" };
    applySettings(); syncLockOptions();
    renderNav(); renderCards(true);
    if (trashShown()) renderTrashView($("#content"));
    toast(`Backup from ${day} restored.`);
  } finally { settle(false); }
}
function trashAskOldPassword(wrap, b, day, e, err) {
  const list = wrap.querySelector(".trash-bks"); if (list) list.hidden = true;
  const p = wrap.querySelector(".dialog > p"); if (p) p.textContent = "This backup was made before you changed your password. Enter the password it was made with.";
  wrap.querySelector("#trashBkT").textContent = `Backup from ${day}`;
  wrap.querySelector("#trashBkErr").insertAdjacentHTML("beforebegin", `<label class="dialog-label" for="trashBkPw">Password for this backup</label><input type="password" id="trashBkPw" autocomplete="off">`);
  const input = wrap.querySelector("#trashBkPw"), go = wrap.querySelector("#trashBkGo");
  input.focus();
  go.onclick = () => { if (!input.value) { err("Enter the password this backup was made with."); input.focus(); return; } trashRunRestore(wrap, b, day, e, input.value, err); };
  input.addEventListener("keydown", ev => { if (ev.key === "Enter" && !ev.isComposing && !go.disabled) { ev.preventDefault(); go.click(); } });
}
