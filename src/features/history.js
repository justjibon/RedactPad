/* RedactPad 2.0 — history (Track C3): card versions (last 10, restore) and encrypted autosave drafts (recovery after a crash or lock). */

/* ---------- card history (F5) ----------
   A Version is the card's content BEFORE a save (newest first). Budgets (spec section 1): 10 versions and 256 KB serialized per
   card, a single version over 256 KB is not kept, 4 MB vault-wide (the globally oldest versions go first). */
const histLimits = { max: 10, card: 262144, vault: 4194304 };
const histSizes = new WeakMap(); // version object → JSON length (versions never change after they are made)
const histSize = v => { let n = histSizes.get(v); if (n == null) { n = JSON.stringify(v).length; histSizes.set(v, n); } return n; };
const histListSize = list => list.reduce((n, v) => n + histSize(v), 0) + list.length + 1; // == JSON.stringify(list).length
const histFieldSig = c => JSON.stringify([c.template || "", (c.fields || []).map(f => [f.key, f.label, f.value, f.type])]);
const histAttSig = c => JSON.stringify((c.attachments || []).map(a => a.id || a.name));
// what counts as a change: everything editable except pinned (and `updated`)
const histSig = c => JSON.stringify([c.title, c.body, c.color, histFieldSig(c), c.tags || [], c.due || "", histAttSig(c)]);
const histContent = c => clone({ title: c.title, body: c.body, color: c.color, template: c.template || "", fields: c.fields || [], tags: c.tags || [], due: c.due || "", attachments: c.attachments || [] });

// Called when an existing card is saved: if its content changed, put the previous content in next.history (newest first, max 10).
function recordVersion(prev, next) {
  if (!prev || !next) return;
  const list = Array.isArray(prev.history) ? prev.history.slice() : []; // always from the stored card (the editor's copy may be stale)
  if (histSig(prev) !== histSig(next)) {
    const v = { at: num(prev.updated, Date.now()), ...histContent(prev) };
    if (histSize(v) <= histLimits.card) list.unshift(v);
  }
  list.length = Math.min(list.length, histLimits.max);
  while (list.length && histListSize(list) > histLimits.card) list.pop();
  next.history = list;
  histTrimVault(next);
}
// Vault-wide budget: drop the globally oldest versions (live cards, trashed cards and `next`, which replaces the stored card).
function histTrimVault(next) {
  if (!data) return;
  const cards = [next];
  const add = c => { if (c && c !== next && c.id !== next.id && Array.isArray(c.history) && c.history.length) cards.push(c); };
  data.boards.forEach(b => b.cards.forEach(add));
  (data.trash || []).forEach(t => { if (t?.kind === "card") add(t.card); else if (t?.kind === "board") (t.board?.cards || []).forEach(add); });
  const all = cards.flatMap(c => c.history);
  let total = all.reduce((n, v) => n + histSize(v), 0);
  if (total <= histLimits.vault) return;
  all.sort((a, b) => a.at - b.at);
  const drop = new Set();
  for (const v of all) { if (total <= histLimits.vault) break; drop.add(v); total -= histSize(v); }
  cards.forEach(c => { if (c.history.some(v => drop.has(v))) c.history = c.history.filter(v => !drop.has(v)); });
}

const histFind = id => { for (const b of data?.boards || []) { const c = b.cards.find(x => x.id === id); if (c) return { b, c }; } return null; };
const histWhen = t => hhmm(t) + (dayKey(new Date(t)) === dayKey() ? " today" : " on " + fmtDate(t));
function histWordDiff(a, b) { // bag of words: [added in b, removed from a]
  const bag = s => { const m = new Map(); for (const w of String(s || "").match(/\S+/g) || []) m.set(w, (m.get(w) || 0) + 1); return m; };
  const A = bag(a), B = bag(b); let add = 0, rem = 0;
  for (const [w, n] of B) add += Math.max(0, n - (A.get(w) || 0));
  for (const [w, n] of A) rem += Math.max(0, n - (B.get(w) || 0));
  return [add, rem];
}
// "+12 / −3 words · fields changed": what this version changed compared with the version before it
function histSummary(v, older) {
  if (!older) return "Oldest kept version";
  const [add, rem] = histWordDiff(older.body, v.body), out = [];
  if (add || rem) out.push(`+${add} / −${rem} words`); // two numbers: always "words"
  if (older.title !== v.title) out.push("title changed");
  if (histFieldSig(older) !== histFieldSig(v)) out.push("fields changed");
  if (JSON.stringify(older.tags) !== JSON.stringify(v.tags)) out.push("tags changed");
  if ((older.due || "") !== (v.due || "")) out.push("due date changed");
  if (histAttSig(older) !== histAttSig(v)) out.push("attachments changed");
  if (!out.length && older.color !== v.color) out.push("color changed");
  return out.length ? out.join(" · ").replace(/^[a-z]/, c => c.toUpperCase()) : "No text changes";
}

// Card panel → History button. Two panes: versions | preview (secrets masked, redactions hidden, no live 2FA codes).
function showHistory(ctx) {
  const loc = histFind(ctx.cardId); if (!loc || !loc.c.history.length) return;
  const e = epoch;
  let sel = 0;
  const wrap = modal(`<header class="hist-head"><h2 id="hist-t">Version history</h2><p>Earlier saved versions of this card. The last ${histLimits.max} are kept.</p></header>
    <div class="hist-main"><div class="hist-list" id="histList" role="listbox" aria-labelledby="hist-t"></div><div class="hist-pane" id="histPane"></div></div>
    <footer class="hist-foot"><button type="button" class="danger" id="histClear">${ico("trash")} Clear history</button><button type="button" class="secondary" id="histClose">Close</button></footer>`, { dialogCls: "hist-dialog" });
  wrap.querySelector("section").setAttribute("aria-labelledby", "hist-t");
  const q = s => wrap.querySelector(s), card = () => histFind(ctx.cardId)?.c;
  const close = () => closeLayer(wrap);
  q("#histClose").onclick = close;
  const syncButton = () => { // the panel's History button and the editor's copy follow the stored card
    const h = ctx.q("#history"), c = card(); if (ctx.isClosed()) return;
    if (h && !ctx.isDirty()) h.disabled = !c?.history.length;
    if (c && editing) editing.history = clone(c.history);
  };
  const draw = focus => {
    const c = card(); if (!c || !c.history.length) { close(); syncButton(); return; }
    sel = Math.max(0, Math.min(sel, c.history.length - 1));
    q("#histList").innerHTML = c.history.map((v, i) => `<div class="hist-item" role="option" id="hist-o${i}" data-i="${i}" aria-selected="${i === sel}" tabindex="${i === sel ? 0 : -1}">
      <b class="pv">${esc(v.title || "Untitled card")}</b><small>${esc(ago(v.at))} · ${esc(fmtDateTime(v.at))}</small><small class="hist-sum">${esc(histSummary(v, c.history[i + 1]))}</small></div>`).join("");
    q("#histList").querySelectorAll("[data-i]").forEach(el => { el.onclick = () => pick(+el.dataset.i, true); });
    drawPane(c.history[sel]);
    if (focus) q(`#hist-o${sel}`)?.focus();
  };
  const pick = (i, focus) => { sel = i; draw(focus); };
  q("#histList").addEventListener("keydown", ev => {
    const n = card()?.history.length || 0, to = { ArrowDown: sel + 1, ArrowUp: sel - 1, Home: 0, End: n - 1 }[ev.key];
    if (to == null) return; ev.preventDefault(); if (to >= 0 && to < n && to !== sel) pick(to, true);
  });
  const drawPane = v => {
    const pane = q("#histPane"), tpl = v.template && TEMPLATES[v.template];
    const meta = [tpl ? `<span class="chip sm">${ico(tpl.icon)}${esc(tpl.label)}</span>` : "", v.due ? `<span class="chip sm">${ico("calendar")}Due ${esc(fmtDate(v.due))}</span>` : "", ...v.tags.map(t => `<span class="chip sm pv">#${esc(t)}</span>`)].join("");
    pane.innerHTML = `<div class="hist-pane-head"><div class="hist-when"><b>Version from ${esc(fmtDateTime(v.at))}</b><small>${esc(ago(v.at))}</small></div>
      <div class="hist-actions"><button type="button" class="secondary" id="histDel">${ico("trash")} Delete this version</button><button type="button" class="primary" id="histRestore">${ico("undo")} Restore this version</button></div></div>
      <div class="hist-preview" role="region" aria-label="Preview of this version" tabindex="0">
        <h3 class="hist-title pv">${esc(v.title || "Untitled card")}</h3>${meta ? `<div class="hist-meta">${meta}</div>` : ""}
        <div class="hist-fields"></div><div class="hist-note note-view">${renderNoteHTML(v.body, {})}</div>
        ${v.attachments.length ? `<p class="hist-atts">${ico("clip")}<span><b>Attachments:</b> ${esc(v.attachments.map(a => a.name).join(", "))}</span></p>` : ""}</div>`;
    const fieldsEl = pane.querySelector(".hist-fields");
    try { renderFieldsView(fieldsEl, { ...v, id: ctx.cardId }, { preview: true }); } catch (err) { console.error(err); }
    if (!fieldsEl.innerHTML.trim() && v.fields.some(f => f.value)) // until fields.js renders previews: label — value, secrets masked
      fieldsEl.innerHTML = `<dl class="hist-fallback">${v.fields.filter(f => f.value).map(f => `<div><dt>${esc(f.label || "Field")}</dt><dd>${isSecretField(f) ? "••••••••" : esc(f.value)}</dd></div>`).join("")}</dl>`;
    // the preview is read-only: nothing in the note reveals, opens or toggles
    pane.querySelectorAll(".hist-note button, .hist-note input, .hist-note select, .hist-note textarea").forEach(x => { x.disabled = true; x.tabIndex = -1; });
    pane.querySelector("#histRestore").onclick = () => restore(v);
    pane.querySelector("#histDel").onclick = () => remove(v);
  };
  const remove = async v => {
    if (!await askToConfirm({ title: "Delete this version?", text: `The version from ${fmtDateTime(v.at)} will be deleted. This cannot be undone.`, confirmLabel: "Delete version" })) return;
    const c = card(); if (!live(e) || !c) return;
    c.history = c.history.filter(x => x !== v);
    syncButton(); draw(true);
    const r = await save(); if (live(e) && r?.ok) toast("Version deleted");
  };
  q("#histClear").onclick = async () => {
    const n = card()?.history.length || 0;
    if (!await askToConfirm({ title: "Clear history?", text: `Delete ${n === 1 ? "the earlier version" : `all ${n} earlier versions`} of this card? This cannot be undone.`, confirmLabel: "Clear history" })) return;
    const c = card(); if (!live(e) || !c) return;
    c.history = []; close(); syncButton();
    const r = await save(); if (live(e) && r?.ok) toast("History cleared");
  };
  const restore = async v => {
    if (!histFind(ctx.cardId)) return;
    if (data.drafts?.[ctx.cardId]) { // restoring would silently revert the draft later: ask first
      if (!await askToConfirm({ title: "Discard unsaved changes?", text: "This card has unsaved changes kept as a draft. Discard them and restore this version?", confirmLabel: "Discard and restore" })) return;
      if (!live(e)) return;
      clearDraft(ctx.cardId);
    }
    const loc2 = histFind(ctx.cardId); if (!loc2) return;
    const { b, c } = loc2, next = { ...c, ...histContent(v), updated: Date.now() }; // keeps id, pinned, created
    recordVersion(c, next); // the current content becomes a version first
    b.cards[b.cards.indexOf(c)] = next;
    q("#histRestore").disabled = true;
    const r = await save();
    if (!live(e)) return;
    closeLayer(wrap); if (!ctx.isClosed()) ctx.close();
    if (boardId !== b.id) { boardId = b.id; renderNav(); }
    renderCards(false); histSyncBanner();
    openCard(next.id, true, true);
    if (r?.ok) toast("Version restored");
  };
  draw(false);
  q(`#hist-o${sel}`)?.focus();
}

/* ---------- drafts (F7) ----------
   Edit mode: 3 s after the last change and at least every 15 s while typing, a dirty editor is kept as data.drafts[key] and the
   vault is saved quietly. Saving, discarding or deleting the card removes the draft; every lock reason writes a final one.
   Nothing is ever overwritten: when the card already has a draft this panel did not write (not restored or discarded yet), the
   new draft keeps it as `older` (a chain, newest first). Discarding a draft brings back the one below it. */
const histTiming = { idle: 3000, max: 15000, retry: 10000 };
const histPanels = new WeakMap(); // ctx → {wrote: data.drafts[key] is this panel's own draft (it wrote it, or was opened from it)}

// Remove the draft for this key (and any older ones it keeps) from data.drafts. Returns true if one was removed (the caller saves).
function clearDraft(key) { if (!data?.drafts?.[key]) return false; delete data.drafts[key]; return true; }
const histOwned = ctx => !!histPanels.get(ctx)?.wrote;
// The newest draft of this card that the panel does not own: what #notice offers to Restore / Discard.
const histBase = ctx => { const d = data?.drafts?.[ctx.draftKey]; return (histOwned(ctx) ? d?.older : d) || null; };
// Take draft d out of the card's chain; the draft it kept as `older` takes its place. Returns true if it was found.
function histDropDraft(key, d) {
  let parent = null, cur = data?.drafts?.[key];
  while (cur && cur !== d) { parent = cur; cur = cur.older; }
  if (!cur) return false;
  if (parent) { if (cur.older) parent.older = cur.older; else delete parent.older; }
  else if (cur.older) data.drafts[key] = cur.older; else delete data.drafts[key];
  return true;
}
// The panel lets go of its own draft (Save, Cancel → Discard, every change undone); older drafts it kept stay. True if changed.
function histReleaseDraft(ctx) {
  const st = histPanels.get(ctx), d = data?.drafts?.[ctx.draftKey];
  if (!st?.wrote) return false;
  st.wrote = false;
  return !!d && histDropDraft(ctx.draftKey, d);
}
// Synchronously store the open editor's unsaved content as a draft (lock() saves the vault right after).
function writeDraft(ctx) {
  if (!data || !ctx || ctx.viewOnly || ctx.isClosed?.() || !editing) return false;
  if (ctx.committing || histCommitted()) return false; // Save / Create card has started: the content is in the card already
  let st = histPanels.get(ctx); if (!st) histPanels.set(ctx, st = { wrote: false });
  const older = histBase(ctx); // an unresolved older draft is kept inside the new one
  data.drafts ||= {};
  data.drafts[ctx.draftKey] = { key: ctx.draftKey, cardId: ctx.cardId || "", boardId: ctx.board?.id || "", at: Date.now(), card: { ...histContent(editing), pinned: !!editing.pinned }, ...(older ? { older } : {}) };
  st.wrote = true;
  return true;
}
const histCommitted = () => !!editing && !!data && data.boards.some(b => b.cards.includes(editing)); // the editor's copy was saved into a board
// drafts worth recovering: their card exists (drafts of trashed cards travel in Trash), or they are new-card drafts
const histDrafts = () => Object.values(data?.drafts || {}).filter(d => d.key.startsWith("new:") || histFind(d.cardId || d.key)).sort((a, b) => b.at - a.at);
function histSyncBanner() { // refresh the main-view banner while it shows
  if (!data || !banners.has("drafts")) return;
  if (!histDrafts().length) hideBanner("drafts"); else recoverDrafts();
}
// Confirm, then discard draft d of the card `key` (an older draft it kept takes its place).
async function histDiscard(d, key = d.key) {
  const title = d.card.title.trim() || (key.startsWith("new:") ? "a new card" : "Untitled card"), e = epoch;
  if (!await askToConfirm({ title: "Discard unsaved changes?", text: `The unsaved changes to “${title}” from ${histWhen(d.at)} will be deleted.`, confirmLabel: "Discard" })) return false;
  if (!live(e)) return false;
  if (histDropDraft(key, d)) save({ quiet: true });
  histSyncBanner();
  return true;
}
// The #notice banner of a card with a draft the panel does not own: Restore (edit mode with the draft, dirty) / Discard.
function histNotice(ctx) {
  const el = ctx.q("#notice"), d = histBase(ctx); if (!el || ctx.isClosed()) return;
  if (!d) {
    if (!el.innerHTML) return;
    el.innerHTML = "";
    if (ctx.viewOnly && !data?.drafts?.[ctx.cardId]) ctx.q("#noteview")?.querySelectorAll(".note-cb").forEach(cb => { cb.disabled = false; }); // checklists work again
    return;
  }
  const text = histOwned(ctx) ? `An older draft of this card from ${histWhen(d.at)} is also kept.` : `This card has unsaved changes from ${histWhen(d.at)}.`;
  el.innerHTML = `<div class="banner warn hist-notice" role="status">${ico("alert")}<span class="banner-text">${esc(text)}</span><span class="banner-actions"><button type="button" class="banner-btn" data-hn="restore">Restore</button><button type="button" class="banner-btn" data-hn="discard">Discard</button></span></div>`;
  el.querySelector('[data-hn="restore"]').onclick = async () => {
    const cur = histBase(ctx), e = epoch; if (!cur || ctx.isClosed()) return;
    if (ctx.isDirty() && !await askToConfirm({ title: "Restore this draft?", text: `Replace your changes with the draft from ${histWhen(cur.at)}?`, confirmLabel: "Replace", danger: false })) return;
    if (!live(e) || ctx.isClosed() || histBase(ctx) !== cur) return;
    const st = histPanels.get(ctx); if (st) st.wrote = false;
    data.drafts[ctx.draftKey] = cur; // the restored draft becomes the card's draft (replacing what was typed here, as confirmed)
    ctx.reopenEdit({ draft: clone(cur) });
  };
  el.querySelector('[data-hn="discard"]').onclick = async () => {
    const cur = histBase(ctx); if (!cur) return;
    if (!await histDiscard(cur, ctx.draftKey) || ctx.isClosed()) return;
    histNotice(ctx); // an even older draft, if there is one, shows next
    (histBase(ctx) ? el.querySelector('[data-hn="restore"]') : ctx.viewOnly ? ctx.q("#edit") : ctx.q("#body"))?.focus({ preventScroll: true });
  };
}
// Card panel: autosave timer, "Unsaved · draft kept 14:02" chip (#draftchip) and the draft banner (#notice).
function wireDrafts(ctx) {
  if (!data) return;
  const key = ctx.draftKey, e = epoch, chip = ctx.q("#draftchip"), from = ctx.opts?.draft;
  const st = { wrote: !!from };
  let timer = 0, since = 0, errShown = false;
  histPanels.set(ctx, st);
  histNotice(ctx);
  ctx.onClose(() => {
    clearTimeout(timer); timer = 0;
    if (!live(e)) return; // locking: the draft stays
    if (!ctx.viewOnly && st.wrote && !ctx.isDirty() && !histCommitted() && histReleaseDraft(ctx)) save({ quiet: true }); // closed after undoing every change
    histSyncBanner();
  });
  if (ctx.viewOnly) return;
  const setChip = (text, err = false) => {
    chip.textContent = text; chip.classList.toggle("hist-chip-err", err);
    chip.title = err ? "Your changes are still here. RedactPad keeps trying to save a draft." : text ? "Unsaved changes are kept encrypted in the vault until you save or cancel." : "";
  };
  if (from) setChip("Unsaved · draft kept " + hhmm(from.at));
  function schedule() {
    if (ctx.isClosed() || !live(e)) return;
    const now = Date.now(); if (!since) since = now;
    clearTimeout(timer); timer = setTimeout(tick, Math.max(0, Math.min(histTiming.idle, since + histTiming.max - now)));
  }
  async function tick() {
    timer = 0; since = 0;
    if (!live(e) || ctx.isClosed() || histCommitted()) return;
    if (!ctx.isDirty()) { if (histReleaseDraft(ctx)) save({ quiet: true }); setChip(""); return; }
    if (!writeDraft(ctx)) return;
    const r = await save({ quiet: true });
    if (!live(e) || ctx.isClosed()) return;
    if (r?.ok) { if (data.drafts[key] && histOwned(ctx)) setChip("Unsaved · draft kept " + hhmm(data.drafts[key].at)); }
    else if (r?.code !== "locked") {
      setChip("Draft not saved — retrying", true);
      if (!errShown) { errShown = true; toast("Couldn't save a draft of your changes. RedactPad will keep trying.", "error"); }
      if (!timer) timer = setTimeout(tick, histTiming.retry);
    }
  }
  ctx.onChange(schedule);
}

// After unlock: banner "Unsaved changes in 2 cards" [Review] [Dismiss] → dialog with Restore / Discard per draft.
function recoverDrafts() {
  if (!data) return;
  const n = histDrafts().length;
  if (!n) { hideBanner("drafts"); return; }
  showBanner("drafts", { kind: "info", text: `Unsaved changes in ${n} card${n === 1 ? "" : "s"}`, actions: [{ label: "Review", run: histReview }, { label: "Dismiss", run: () => hideBanner("drafts") }] });
}
function histReview() {
  if (!data) return;
  const e = epoch;
  const wrap = modal(`<h2 id="hd-t">Unsaved changes</h2><p>These cards have changes that were never saved. Restore one to keep editing it, or discard it.</p><div class="hist-drafts" id="hdList"></div><div class="dialog-actions"><button type="button" class="secondary" id="hdClose">Close</button></div>`, { wide: true, dialogCls: "hist-drafts-dialog" });
  wrap.querySelector("section").setAttribute("aria-labelledby", "hd-t");
  const q = s => wrap.querySelector(s);
  q("#hdClose").onclick = () => closeLayer(wrap);
  const draw = () => {
    const list = histDrafts();
    if (!list.length) { closeLayer(wrap); hideBanner("drafts"); return; }
    q("#hdList").innerHTML = list.map(d => {
      const isNew = d.key.startsWith("new:"), loc = isNew ? null : histFind(d.cardId || d.key);
      const bd = loc?.b || data.boards.find(b => b.id === d.boardId) || board();
      const title = d.card.title.trim() || (isNew ? "New card" : "Untitled card");
      return `<div class="list-row hist-draft" role="group" aria-label="${esc(title)}"><span class="hist-draft-ico">${ico(isNew ? "plus" : "edit")}</span><div class="list-main"><b class="pv">${esc(title)}</b><small><span class="pv">${esc(bd.name)}</span>${isNew ? " · new card" : ""} · ${esc(fmtDateTime(d.at))}${d.older ? " · an older draft is kept too" : ""}</small></div>
        <button type="button" class="primary" data-hd-restore="${esc(d.key)}">Restore</button><button type="button" class="secondary" data-hd-discard="${esc(d.key)}">Discard</button></div>`;
    }).join("");
    q("#hdList").querySelectorAll("[data-hd-restore]").forEach(btn => btn.onclick = () => { closeLayer(wrap); histRestoreDraft(btn.dataset.hdRestore); });
    q("#hdList").querySelectorAll("[data-hd-discard]").forEach(btn => btn.onclick = async () => {
      const d = data?.drafts?.[btn.dataset.hdDiscard]; if (!d) return;
      if (await histDiscard(d, btn.dataset.hdDiscard) && live(e) && wrap.isConnected) { draw(); (q("#hdList button.primary") || q("#hdClose"))?.focus(); }
    });
  };
  draw();
  q("#hdList button.primary")?.focus();
}
// Open the draft's card in edit mode with the draft (dirty). Cards are found by id across boards; a new-card draft goes to its
// board, or to the current board when that one is gone.
function histRestoreDraft(key) {
  const d = data?.drafts?.[key]; if (!d) return;
  const isNew = key.startsWith("new:"), loc = isNew ? null : histFind(d.cardId || key);
  if (!isNew && !loc) { toast("This card no longer exists.", "error"); histSyncBanner(); return; }
  const target = loc?.b || data.boards.find(b => b.id === d.boardId) || board();
  if (boardId !== target.id) { boardId = target.id; renderNav(); renderCards(false); }
  if (isNew) d.boardId = target.id;
  openCard(isNew ? null : loc.c.id, false, false, { draft: clone(d) });
}
