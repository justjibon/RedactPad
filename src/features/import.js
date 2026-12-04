/* RedactPad 2.0 — import (Track O2): passwords from CSV (browsers, Bitwarden, KeePass), notes from .txt/.md files,
   and shared cards (.rpshare). Also owns the USB-mode card on the unlock screen (in gate()). */

const IMP_MAX_ROWS = 5000, IMP_MAX_CSV = 10 * 1048576;
// Column aliases (header names, case-insensitive). The first alias found wins.
const IMP_COLS = {
  title: ["name", "title", "account"], url: ["url", "login_uri", "web site", "website", "uri"],
  username: ["username", "login_username", "login name", "user name", "user"], password: ["password", "login_password"],
  notes: ["notes", "note", "comments", "extra"], totp: ["login_totp", "totp", "otpauth", "otp"], folder: ["folder", "group", "grouping"],
  type: ["type"], changed: ["timepasswordchanged"]
};

const impPlural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const impList = parts => (parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + " and " + parts.at(-1));
const impReason = r => (r === "too-large" ? "too large" : r === "unreadable" ? "couldn't be read" : String(r || "skipped"));
const impSkipped = list => (Array.isArray(list) ? list : []).map(x => `${x?.name || "a file"} (${impReason(x?.reason)})`).join(", ");
const impNewBoardName = () => `Imported ${fmtDate(new Date())}`;
const impDay = t => { const d = new Date(t); return dayKey(d) === dayKey() ? "today" : d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }); };

/* ---------- CSV ---------- */
// Single-pass CSV parser: quotes, "" escapes, newlines inside quotes, CRLF/LF/CR, BOM, "," or ";" (whichever the header uses more).
// → {ok:true, delimiter, header, rows (≤ maxRows), extra (rows over the limit)} | {ok:false, row, error}. Rows are numbered like a
// spreadsheet: the header is row 1. Blank lines are skipped.
function impParseCsv(text, { maxRows = IMP_MAX_ROWS, maxChars = IMP_MAX_CSV } = {}) {
  let s = typeof text === "string" ? text : "";
  if (s.length > maxChars) return { ok: false, row: 0, error: "This file is larger than 10 MB." };
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  let commas = 0, semis = 0;
  for (let i = 0, q = false; i < s.length; i++) {
    const c = s[i];
    if (c === '"') q = !q;
    else if (!q) { if (c === "\n" || c === "\r") break; if (c === ",") commas++; else if (c === ";") semis++; }
  }
  const d = semis > commas ? ";" : ",", n = s.length, rows = [];
  let row = [], rec = 1, extra = 0, i = 0;
  const plainEnd = k => { while (k < n) { const c = s[k]; if (c === d || c === "\n" || c === "\r") break; k++; } return k; };
  const endRecord = () => {
    if (!(row.length === 1 && row[0] === "")) { if (rows.length <= maxRows) rows.push(row); else extra++; }
    row = []; rec++;
  };
  while (i < n) {
    if (s[i] === '"') {
      let v = ""; i++;
      for (;;) {
        const j = s.indexOf('"', i);
        if (j < 0) return { ok: false, row: rec, error: `Row ${rec} has a quote that is never closed.` };
        v += s.slice(i, j);
        if (s[j + 1] === '"') { v += '"'; i = j + 2; } else { i = j + 1; break; }
      }
      const k = plainEnd(i); row.push(v + s.slice(i, k)); i = k; // text after the closing quote is kept as typed
    } else { const k = plainEnd(i); row.push(s.slice(i, k)); i = k; }
    if (i >= n) break;
    if (s[i] === d) { i++; if (i >= n) row.push(""); continue; }
    i += s[i] === "\r" && s[i + 1] === "\n" ? 2 : 1;
    endRecord();
  }
  if (row.length) endRecord();
  return { ok: true, delimiter: d, header: rows[0] || [], rows: rows.slice(1), extra };
}
function impSource(h) { // h: lowercased header names
  const has = x => h.includes(x);
  if (has("login_uri") || has("login_username") || has("login_password")) return "Bitwarden";
  if (has("timepasswordchanged") || has("httprealm")) return "Firefox";
  if (has("grouping") && has("extra")) return "LastPass";
  if (has("otpauth")) return "1Password";
  if (has("group") && has("title")) return "KeePass";
  if (has("name") && has("url") && has("username") && has("password")) return "Chrome or Edge";
  return "";
}
function impHost(url) {
  if (!url) return "";
  try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : "https://" + url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
// Rows → import items {template:"login"|"", title, body, values:{username,password,url,totp}, tags, changed}.
// → {none:true} when no login columns exist, else {source, items, unsupported}.
function impReadLogins(header, rows, now = Date.now()) {
  const h = header.map(x => String(x ?? "").trim().toLowerCase()), col = {};
  for (const [k, names] of Object.entries(IMP_COLS)) col[k] = names.map(x => h.indexOf(x)).find(i => i >= 0) ?? -1;
  if (col.url < 0 && col.username < 0 && col.password < 0) return { none: true };
  const get = (r, k) => (col[k] >= 0 ? String(r[col[k]] ?? "").trim() : "");
  const items = []; let unsupported = 0;
  for (const r of rows) {
    const type = get(r, "type").toLowerCase(), title = get(r, "title"), body = get(r, "notes");
    if (col.type >= 0 && type && type !== "login" && type !== "note") { unsupported++; continue; } // Bitwarden cards, identities…
    const folder = get(r, "folder"), tags = normTags([folder.replace(/[\\/]+/g, "-")]);
    if (type === "note") { if (title || body) items.push({ template: "", title: title || "Imported note", body, values: {}, tags, changed: now }); continue; }
    const values = { username: get(r, "username"), password: get(r, "password"), url: get(r, "url"), totp: get(r, "totp") };
    if (!title && !body && !Object.values(values).some(Boolean)) continue; // an empty row
    const ch = Number(get(r, "changed"));
    items.push({ template: "login", title: title || impHost(values.url) || values.username || "Imported login", body, values, tags, changed: ch > 0 && ch <= now + 864e5 ? ch : now });
  }
  return { source: impSource(h), items, unsupported };
}
// Duplicate key: title + Field.key username/url/password (notes: title + body).
const impFieldVal = (c, k) => c.fields.find(f => f.key === k)?.value || "";
const impKeyOf = (title, tpl, v, body) => JSON.stringify([String(title).trim(), v.username || "", v.url || "", v.password || "", tpl ? "" : String(body).trim()]);
const impCardKey = c => impKeyOf(c.title, c.template, { username: impFieldVal(c, "username"), url: impFieldVal(c, "url"), password: impFieldVal(c, "password") }, c.body);
// Mark items that are already in the vault (or earlier in this import): item.dup = true.
function impMarkDups(items) {
  const seen = new Set(allCards().map(({ c }) => impCardKey(c)));
  for (const it of items) { const k = impKeyOf(it.title, it.template, it.values, it.body); it.dup = seen.has(k); seen.add(k); }
  return items.filter(x => x.dup).length;
}
function impMakeCard(it, now) {
  const c = blank(); c.title = it.title.slice(0, 500); c.body = it.body; c.tags = it.tags; c.created = c.updated = now;
  if (it.template === "login") {
    c.template = "login"; c.color = TEMPLATES.login.color;
    c.fields = templateFields("login", { totp: true }).filter(f => f.key !== "totp" || it.values.totp || S().totp).map(f => {
      const value = String(it.values[f.key] || "").slice(0, 10000);
      return { ...f, value, changed: value ? (f.key === "password" ? it.changed : now) : 0 };
    });
  }
  return c;
}
const impCountText = (logins, notes) => impList([logins ? impPlural(logins, "login") : "", notes ? impPlural(notes, "note") : ""].filter(Boolean));

/* ---------- shared pieces ---------- */
function impMessage(title, text) {
  const wrap = modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="dialog-actions"><button type="button" class="primary" id="impMsgOk">OK</button></div>`);
  wrap.querySelector("#impMsgOk").onclick = () => closeLayer(wrap);
  wrap.querySelector("#impMsgOk").focus();
}
function impBoardPicker(toCurrent) {
  const cur = board();
  return `<label class="dialog-label" for="impBoard">Add to board</label><select class="select imp-select" id="impBoard"><option value="">New board: ${esc(impNewBoardName())}</option>${data.boards.map(b => `<option value="${esc(b.id)}" ${toCurrent && b.id === cur.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>`;
}
// Insert cards at the top of the chosen board (or a new one), switch the view there, save, and toast with Undo.
function impApply(cards, targetId, text) {
  const e = epoch, prev = boardId;
  let bd = targetId ? data.boards.find(b => b.id === targetId) : null;
  const created = !bd; if (created) { bd = newBoard(impNewBoardName(), { color: BOARD_COLORS[data.boards.length % BOARD_COLORS.length] }); data.boards.push(bd); }
  bd.cards.unshift(...cards);
  setView({ type: "board", id: bd.id });
  save();
  const ids = new Set(cards.map(c => c.id)), bid = bd.id;
  toast(text, "ok", { action: { label: "Undo", run: () => impUndo(e, bid, ids, created, prev) } });
  return bd;
}
function impUndo(e, bid, ids, created, prev) {
  if (!live(e)) return;
  const bd = data.boards.find(b => b.id === bid);
  if (bd) {
    bd.cards = bd.cards.filter(c => !ids.has(c.id));
    if (created && !bd.cards.length) {
      data.boards = data.boards.filter(b => b !== bd);
      if (!data.boards.length) data.boards.push(newBoard("My board"));
      if (boardId === bid) boardId = data.boards.some(b => b.id === prev) ? prev : data.boards[0].id;
    }
  }
  renderNav(); renderCards(false); save(); toast("Import undone");
}

/* ---------- flows ---------- */
// Settings → Import.
function showImport() {
  if (!data) return;
  const choices = [["csv", "key", "Passwords from a CSV file", "Exported from a browser, Bitwarden, KeePass, LastPass or 1Password."],
    ["text", "note", "Notes from text files", "Each .txt or .md file becomes a note card."],
    ["share", "send", "A shared card", "A .rpshare file someone sent you, with its password."]];
  const wrap = modal(`<h2 id="impT">Import</h2><p>Passwords from CSV, notes from text files, or a shared card.</p><div class="imp-choices">${choices.map(([k, ic, t, d]) => `<button type="button" class="imp-choice" data-imp="${k}"><span class="imp-choice-icon">${ico(ic)}</span><span class="imp-choice-text"><b>${esc(t)}</b><small>${esc(d)}</small></span>${ico("right", "imp-chev")}</button>`).join("")}</div><div class="dialog-actions"><button type="button" class="secondary" id="impCancel">Cancel</button></div>`, { dialogCls: "imp-dialog", wide: true });
  wrap.querySelector(".dialog").setAttribute("aria-labelledby", "impT");
  wrap.querySelector("#impCancel").onclick = () => closeLayer(wrap);
  const flows = { csv: impCsv, text: impText, share: impShare };
  wrap.querySelectorAll("[data-imp]").forEach(b => b.onclick = () => { closeLayer(wrap); flows[b.dataset.imp](); });
  wrap.querySelector("[data-imp]").focus();
}
async function impCsv() {
  const e = epoch, r = await window.atlas.importReadFiles("csv");
  if (!live(e) || r?.canceled) return;
  if (!r?.ok) { toast(r?.error || "Could not read the file.", "error"); return; }
  const files = (r.files || []).filter(f => f && typeof f.text === "string"), skipped = impSkipped(r.skipped);
  if (!files.length) { if (skipped) toast("Skipped " + skipped, "error"); return; }
  const items = [], sources = new Set(); let unsupported = 0, extra = 0, rowCount = 0;
  const NONE = "No logins found in this file. RedactPad looks for columns such as name, url, username and password.";
  for (const f of files) {
    const p = impParseCsv(f.text);
    if (!p.ok) return impMessage(`Couldn't import “${f.name}”`, p.error + " Fix the file and try again.");
    const L = impReadLogins(p.header, p.rows);
    if (L.none) return impMessage("No logins found", files.length > 1 ? `“${f.name}”: ${NONE}` : NONE);
    items.push(...L.items); unsupported += L.unsupported; extra += p.extra; rowCount += p.rows.length + p.extra;
    if (L.source) sources.add(L.source);
  }
  if (!items.length) return impMessage("No logins found", NONE);
  const dups = impMarkDups(items);
  const what = files.length === 1 ? `“${files[0].name}”` : impPlural(files.length, "file");
  const facts = [unsupported ? `${impPlural(unsupported, "unsupported item")} (such as bank cards or identities) will be skipped.` : "",
    extra ? `${impPlural(extra, "row")} over the ${IMP_MAX_ROWS.toLocaleString("en-US")}-row limit will be skipped.` : "", skipped ? "Skipped " + skipped + "." : ""].filter(Boolean);
  const wrap = modal(`<h2 id="impCsvT">Import passwords</h2>
    <p class="imp-sum">Detected: <b>${esc(sources.size ? [...sources].join(", ") : "CSV file")}</b> · ${esc(impPlural(rowCount, "row"))} in ${esc(what)}</p>
    ${facts.length ? `<ul class="imp-facts">${facts.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${impBoardPicker(false)}
    <label class="imp-check"><input type="checkbox" id="impDup" checked ${dups ? "" : "disabled"}><span>Skip duplicates <small>${dups ? `${esc(impPlural(dups, "item"))} already in your vault` : "None found"}</small></span></label>
    <div class="banner warn imp-warn" role="note">${ico("alert")}<span>Delete the CSV file afterwards — it contains your passwords unencrypted.</span></div>
    <div class="dialog-actions"><button type="button" class="secondary" id="impCsvCancel">Cancel</button><button type="button" class="primary" id="impCsvGo"></button></div>`, { dialogCls: "imp-dialog", wide: true });
  wrap.querySelector(".dialog").setAttribute("aria-labelledby", "impCsvT");
  const go = wrap.querySelector("#impCsvGo"), dupBox = wrap.querySelector("#impDup");
  const chosen = () => items.filter(x => !(dupBox.checked && x.dup));
  const label = () => {
    const list = chosen(), l = list.filter(x => x.template).length, n = list.length - l;
    go.disabled = !list.length; go.innerHTML = list.length ? `${ico("upload")} Import ${esc(impCountText(l, n))}` : "Nothing new to import";
  };
  dupBox.onchange = label; label();
  wrap.querySelector("#impCsvCancel").onclick = () => closeLayer(wrap);
  go.onclick = () => {
    if (!live(e) || go.disabled) return;
    const list = chosen(), now = Date.now(), l = list.filter(x => x.template).length, skippedDups = dupBox.checked ? dups : 0;
    const target = wrap.querySelector("#impBoard").value;
    closeLayer(wrap);
    const skips = [skippedDups ? impPlural(skippedDups, "duplicate") : "", unsupported ? impPlural(unsupported, "unsupported item") : "", extra ? impPlural(extra, "row") + " over the limit" : ""].filter(Boolean);
    impApply(list.map(it => impMakeCard(it, now)), target, `Imported ${impCountText(l, list.length - l)}${skips.length ? " · " + impList(skips) + " skipped" : ""}`);
  };
}
async function impText() {
  const e = epoch, r = await window.atlas.importReadFiles("text");
  if (!live(e) || r?.canceled) return;
  if (!r?.ok) { toast(r?.error || "Could not read the files.", "error"); return; }
  const files = (r.files || []).filter(f => f && typeof f.text === "string"), skipped = impSkipped(r.skipped);
  if (!files.length) { if (skipped) toast("Skipped " + skipped, "error"); return; }
  const shown = files.slice(0, 6), more = files.length - shown.length;
  const wrap = modal(`<h2 id="impTxT">Import notes</h2><p class="imp-sum">${esc(impPlural(files.length, "file"))} → ${esc(impPlural(files.length, "note card"))}, titled with the file name.</p>
    <ul class="imp-files">${shown.map(f => `<li>${ico("note")}<span>${esc(f.name)}</span><small>${esc(bytes(new Blob([f.text]).size))}</small></li>`).join("")}${more ? `<li class="imp-more">and ${esc(impPlural(more, "more file"))}</li>` : ""}</ul>
    ${skipped ? `<p class="imp-skip">Skipped ${esc(skipped)}.</p>` : ""}
    ${impBoardPicker(true)}
    <div class="dialog-actions"><button type="button" class="secondary" id="impTxCancel">Cancel</button><button type="button" class="primary" id="impTxGo">${ico("upload")} Import ${esc(impPlural(files.length, "note"))}</button></div>`, { dialogCls: "imp-dialog", wide: true });
  wrap.querySelector(".dialog").setAttribute("aria-labelledby", "impTxT");
  wrap.querySelector("#impTxCancel").onclick = () => closeLayer(wrap);
  wrap.querySelector("#impTxGo").onclick = () => {
    if (!live(e)) return;
    const target = wrap.querySelector("#impBoard").value, now = Date.now(), nSkipped = (r.skipped || []).length;
    closeLayer(wrap);
    const cards = files.map(f => { const c = blank(); c.title = (f.name.replace(/\.[^.]+$/, "") || f.name || "Imported note").slice(0, 500); c.body = f.text; c.created = c.updated = now; return c; });
    impApply(cards, target, `Imported ${impPlural(cards.length, "note")}${nSkipped ? ` · ${impPlural(nSkipped, "file")} skipped` : ""}`);
  };
}
async function impShare() {
  const e = epoch, r = await window.atlas.pickShareFile();
  if (!live(e)) return;
  if (!r?.ok || !r.file) { if (r && !r.canceled && r.error) toast(r.error, "error"); return; }
  const file = r.file, name = String(file).split(/[\\/]/).pop();
  const wrap = modal(`<h2 id="impShT">Open a shared card</h2><p>Enter the password for “${esc(name)}”. The sender should have told you separately.</p>
    <label class="dialog-label" for="impSharePw">Share password</label><div class="imp-pw"><input type="password" id="impSharePw" autocomplete="off" spellcheck="false"><button type="button" class="icon-btn" id="impShareShow" aria-label="Show password" title="Show password">${ico("eye")}</button></div>
    <div class="dialog-error" id="impShareErr" role="alert"></div>
    <div class="dialog-actions"><button type="button" class="secondary" id="impShareCancel">Cancel</button><button type="button" class="primary" id="impShareGo">Open card</button></div>`, { dialogCls: "imp-dialog" });
  wrap.querySelector(".dialog").setAttribute("aria-labelledby", "impShT");
  const input = wrap.querySelector("#impSharePw"), go = wrap.querySelector("#impShareGo"), show = wrap.querySelector("#impShareShow");
  const err = t => { wrap.querySelector("#impShareErr").textContent = t; };
  wrap.querySelector("#impShareCancel").onclick = () => closeLayer(wrap);
  show.onclick = () => { const on = input.type === "password"; input.type = on ? "text" : "password"; show.innerHTML = ico(on ? "eyeOff" : "eye"); show.setAttribute("aria-label", on ? "Hide password" : "Show password"); show.title = show.getAttribute("aria-label"); };
  const open = async () => {
    if (go.disabled) return;
    if (!input.value) { err("Enter the share password."); input.focus(); return; }
    go.disabled = true; go.innerHTML = `<span class="spinner"></span> Opening…`; err("");
    const s = await window.atlas.openShare(file, input.value);
    if (!live(e) || !wrap.isConnected) return;
    go.disabled = false; go.textContent = "Open card";
    if (!s?.ok || !obj(s.card)) { err(s?.error || "Wrong password, or this is not a RedactPad share file."); input.select(); return; }
    input.value = "";
    const c = s.card, now = Date.now();
    const card = normCard({ title: c.title, body: c.body, color: c.color, template: c.template, fields: (Array.isArray(c.fields) ? c.fields : []).map(f => (obj(f) ? { ...f, id: uid() } : f)),
      tags: c.tags, due: c.due, attachments: c.attachments, id: uid(), pinned: false, created: now, updated: now, history: [] });
    closeLayer(wrap);
    const bd = board(); bd.cards.unshift(card);
    setView({ type: "board", id: bd.id });
    save(); toast(`Shared card added to ${bd.name}`);
    openCard(card.id, true);
  };
  go.onclick = open;
  input.addEventListener("keydown", ev => { if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); open(); } });
}

/* ---------- USB mode (F18) ---------- */
// Unlock screen: "Vaults on this drive" card into el; onPick(path) continues the unlock flow with that file.
async function renderPortable(el, onPick) {
  if (!el) return;
  let list;
  try { list = await window.atlas.portableVaults(); } catch { list = []; }
  if (!el.isConnected || !Array.isArray(list)) return;
  list = list.filter(v => v && typeof v.path === "string" && (v.kind === "vault" || v.kind === "old")).slice(0, 8);
  if (!list.length) { el.innerHTML = ""; return; }
  el.classList.add("imp-usb-host");
  const nameOf = v => String(v.name || v.path.split(/[\\/]/).pop() || "Vault").replace(/\.enc$/i, "");
  el.innerHTML = `<section class="imp-usb" aria-labelledby="impUsbT"><h3 id="impUsbT">${ico("usb")} Vaults on this drive</h3><ul class="imp-usb-list">${list.map((v, i) => {
    const name = nameOf(v), meta = [v.mtime ? "edited " + impDay(v.mtime) : "", v.size ? bytes(v.size) : ""].filter(Boolean).join(" · "), old = v.kind === "old";
    return `<li class="imp-usb-row"><span class="imp-usb-name" title="${esc(v.name || name)}"><b>${esc(name)}</b>${meta ? `<small> · ${esc(meta)}</small>` : ""}</span><button type="button" class="${old ? "secondary" : "primary"} imp-usb-go" data-usb="${i}" aria-label="${esc((old ? "Upgrade " : "Unlock ") + name + (old ? "…" : ""))}">${old ? "Upgrade…" : "Unlock"}</button></li>`;
  }).join("")}</ul></section>`;
  el.querySelectorAll("[data-usb]").forEach(b => b.onclick = () => onPick(list[+b.dataset.usb].path));
}
