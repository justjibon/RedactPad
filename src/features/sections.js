/* RedactPad — board titles (sections). A board can hold titles such as "Facebook" or "Instagram", each with its own cards.
   Data: board.sections = [{id, title}], card.section = a title's id ("" = no title). renderer.js calls secBoardHTML / secWire /
   secMenuItems; cards whose title no longer exists are shown under "No title". */

const secList = b => (Array.isArray(b.sections) ? b.sections : (b.sections = []));
const secLoose = b => (typeof b.looseTitle === "string" && b.looseTitle.trim()) || "No title"; // the name of the group for cards without a title (renamable)

// The board view when it has titles: cards without a title first, then one block per title (heading + tools + its cards).
function secBoardHTML(b, list, opts) {
  const secs = secList(b), ids = new Set(secs.map(s => s.id)), manual = !!opts.manual;
  const by = id => list.filter(x => (ids.has(x.c.section) ? x.c.section : "") === id);
  let i = 0;
  const grid = items => `<div class="cards ${manual ? "manual" : ""}">${items.map(x => orgTileHTML(x, i++, opts)).join("")}</div>`;
  const tool = (sid, act, label, icon, extra = "") => `<button type="button" class="icon-btn bsec-btn" data-sact="${act}" data-sec="${esc(sid)}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ico(icon)}</button>`;
  const loose = by("");
  const out = [];
  if (loose.length) out.push(`<section class="bsec bsec-loose"><div class="bsec-head"><h3 class="pv">${esc(secLoose(b))}</h3><small>${loose.length}</small><span class="bsec-tools">${tool("", "rename", "Rename " + secLoose(b), "edit")}</span></div>${grid(loose)}</section>`);
  secs.forEach((s, k) => {
    const items = by(s.id);
    out.push(`<section class="bsec" aria-label="${esc(s.title)}"><div class="bsec-head"><h3 class="pv">${esc(s.title)}</h3><small>${items.length}</small>`
      + `<span class="bsec-tools">${tool(s.id, "new", "New card in " + s.title, "plus")}${tool(s.id, "rename", "Rename " + s.title, "edit")}`
      + `${tool(s.id, "up", "Move " + s.title + " up", "up", k === 0 ? "disabled" : "")}${tool(s.id, "down", "Move " + s.title + " down", "down", k === secs.length - 1 ? "disabled" : "")}${tool(s.id, "rm", "Remove title " + s.title, "trash")}</span></div>`
      + (items.length ? grid(items) : `<p class="bsec-empty">No cards yet. Use + to add one under ${esc(s.title)}.</p>`) + `</section>`);
  });
  return out.join("");
}

function secWire(content, b) {
  const add = content.querySelector("#addsec"); if (add) add.onclick = () => showSectionForm(b);
  content.querySelectorAll("[data-sact]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const a = btn.dataset.sact;
    if (a === "rename" && !btn.dataset.sec) return showSectionForm(b, null, true); // the "No title" group
    const sec = secList(b).find(s => s.id === btn.dataset.sec); if (!sec) return;
    if (a === "new") openCard(null, false, false, { section: sec.id });
    else if (a === "rename") showSectionForm(b, sec);
    else if (a === "up" || a === "down") secMove(b, sec, a === "up" ? -1 : 1);
    else if (a === "rm") secRemove(b, sec);
  });
}

function showSectionForm(b, sec, loose = false) {
  const edit = !!sec || loose, cur = loose ? (b.looseTitle || "") : (sec?.title || "");
  const wrap = modal(`<h2>${edit ? "Rename title" : "Add a title"}</h2><p>Titles split a board into groups, such as Facebook or Instagram. Each title holds its own cards.</p>`
    + `<input type="text" id="secName" maxlength="60" placeholder="${loose ? "No title" : "e.g. Facebook"}" aria-label="Title" value="${esc(cur)}">`
    + `<div class="dialog-actions"><button class="secondary" id="secCancel">Cancel</button><button class="primary" id="secSave">${edit ? "Save" : "Add title"}</button></div>`);
  const input = wrap.querySelector("#secName"); input.focus(); input.select();
  wrap.querySelector("#secCancel").onclick = () => closeLayer(wrap);
  const go = () => {
    const v = input.value.trim(); if (!v && !loose) { input.focus(); return; }
    if (loose) b.looseTitle = v; // empty goes back to "No title"
    else if (sec) sec.title = v; else secList(b).push({ id: uid(), title: v });
    closeLayer(wrap); renderCards(false); persist(edit ? "Title renamed" : "Title added");
  };
  wrap.querySelector("#secSave").onclick = go;
  input.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
}

function secMove(b, sec, d) {
  const l = secList(b), i = l.indexOf(sec), j = i + d; if (i < 0 || j < 0 || j >= l.length) return;
  [l[i], l[j]] = [l[j], l[i]]; persist(); renderCards(false);
}

// Removing a title never deletes cards: they move to "No title".
async function secRemove(b, sec) {
  const n = b.cards.filter(c => c.section === sec.id).length;
  if (!await askToConfirm({ title: "Remove title?", text: `“${sec.title}” will be removed. Its ${n} card${n === 1 ? "" : "s"} stay on this board under “${secLoose(b)}”.`, confirmLabel: "Remove" })) return;
  if (!data || !secList(b).includes(sec)) return;
  b.sections = secList(b).filter(s => s !== sec);
  b.cards.forEach(c => { if (c.section === sec.id) c.section = ""; });
  persist("Title removed"); renderNav(); renderCards(false);
}

// Card right-click menu: move the card to another title of its board.
function secMenuItems(bd, c) {
  const secs = secList(bd); if (!secs.length) return [];
  const cur = secs.some(s => s.id === c.section) ? c.section : "";
  const to = (id, name) => ({ label: name, icon: "folder", pv: true, run: () => { c.section = id; persist("Moved to " + name); renderCards(false); focusTile(c.id); } });
  return ["-", { head: "TITLE" }, ...(cur ? [to("", secLoose(bd))] : []), ...secs.filter(s => s.id !== cur).map(s => to(s.id, s.title))];
}
