/* RedactPad 2.0 — fields (Track C1): card templates, secret fields (hidden, reveal, one-click copy), password generator,
   2FA codes (TOTP, opt-in) and the password health check.
   Secret values (secret, password, totp) never go into an HTML attribute; view mode puts them into the DOM only while
   revealed. Revealed secrets hide again after 30 s, on window blur, on mode switch (the panel is rebuilt) and on lock. */

const fldOpts = { hideMs: 30000 }; // tests may shorten hideMs
const FLD_MASK = "••••••••";
const FLD_TYPE_NAMES = { text: "Text", secret: "Secret", password: "Password", url: "Website", email: "Email", date: "Date", month: "Month", number: "Number", totp: "2FA secret", section: "Section" };
const FLD_ADD = [["text", "Text", "edit"], ["secret", "Secret — hidden text such as a PIN", "lock"], ["password", "Password — hidden, with generator and password health", "key"],
  ["url", "Website", "globe"], ["email", "Email", "mail"], ["date", "Date", "calendar"], ["number", "Number", "hash"], ["totp", "2FA secret", "clock"]];
let fldSeq = 0; // unique ids for hint elements
const fldName = f => String(f.label || "").trim() || FLD_TYPE_NAMES[f.type] || "Field";
const fldHasValue = f => !!String(f?.value ?? "").trim();
// Sections: a field of type "section" is a title row; the fields after it (up to the next section) belong to it.
// fldGroups → [{head: null, items}, {head: sectionField, items}, …] (the first group holds the card's own fields).
function fldGroups(fields) {
  const g = [{ head: null, items: [] }];
  for (const f of Array.isArray(fields) ? fields : []) { if (f.type === "section") g.push({ head: f, items: [] }); else g[g.length - 1].items.push(f); }
  return g;
}
const fldFlat = g => g.flatMap(x => (x.head ? [x.head, ...x.items] : x.items));
// What view mode, copy and export show: fields with a value, plus the section titles that have at least one such field.
function fldShown(fields) {
  const all = Array.isArray(fields) ? fields : [], out = [];
  all.forEach((f, i) => {
    if (f.type === "section") { for (let j = i + 1; j < all.length && all[j].type !== "section"; j++) if (fldHasValue(all[j])) { out.push(f); break; } }
    else if (fldHasValue(f)) out.push(f);
  });
  return out;
}
const FLD_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// Display value: dates via fmtDate, months "YYYY-MM" as "MM/YY", everything else as written.
function fldDisplay(f) {
  const v = String(f.value ?? "");
  if (f.type === "date" && validDue(v)) return fmtDate(v);
  if (f.type === "month" && FLD_MONTH.test(v)) return v.slice(5, 7) + "/" + v.slice(2, 4);
  return v;
}
// A website field's link: as written when it has a scheme, else https:// + host; null when it isn't a safe web/email link.
function fldHref(v) {
  const s = String(v ?? "").trim(); if (!s) return null;
  return /^([a-z][a-z0-9+.-]*:\/\/|mailto:)/i.test(s) ? safeUrl(s) : safeUrl("https://" + s);
}

/* ---------- 2FA codes: RFC 6238 TOTP with crypto.subtle ---------- */
function fldBase32(s) { // → Uint8Array, or null (spaces, hyphens, lowercase and "=" padding allowed; at least 16 characters)
  const t = String(s ?? "").replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (t.length < 16 || /[^A-Z2-7]/.test(t)) return null;
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", out = new Uint8Array(Math.floor(t.length * 5 / 8));
  let acc = 0, bits = 0, j = 0;
  for (const ch of t) { acc = ((acc << 5) | A.indexOf(ch)) & 0xffff; bits += 5; if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255; } }
  return out;
}
// A base32 secret or an otpauth://totp/ URI → {key, digits, period, algo, issuer, account}, or null when invalid.
function fldParseTotp(raw) {
  const s = String(raw ?? "").trim(); if (!s) return null;
  let secret = s, digits = 6, period = 30, algo = "SHA-1", issuer = "", account = "";
  if (/^otpauth:/i.test(s)) {
    const m = /^otpauth:\/\/totp\/([^?#]*)(?:\?([^#]*))?/i.exec(s); if (!m) return null;
    const p = new URLSearchParams(m[2] || "");
    secret = p.get("secret") || "";
    if (p.has("digits")) digits = Number(p.get("digits"));
    if (p.has("period")) period = Number(p.get("period"));
    algo = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" }[(p.get("algorithm") || "SHA1").toUpperCase().replace(/-/g, "")];
    if (!algo || !Number.isInteger(digits) || digits < 6 || digits > 8 || !Number.isInteger(period) || period < 15 || period > 120) return null;
    issuer = p.get("issuer") || "";
    try { account = decodeURIComponent(m[1]); } catch { account = m[1]; }
  }
  const key = fldBase32(secret);
  return key ? { key, digits, period, algo, issuer, account } : null;
}
// The code for cfg at unix time `sec` (seconds).
async function fldTotpCode(cfg, sec) {
  const msg = new Uint8Array(8); let c = Math.floor(sec / cfg.period);
  for (let i = 7; i >= 0; i--) { msg[i] = c % 256; c = Math.floor(c / 256); }
  cfg.ck = cfg.ck || await crypto.subtle.importKey("raw", cfg.key, { name: "HMAC", hash: cfg.algo }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", cfg.ck, msg)), o = h[h.length - 1] & 15;
  const bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** cfg.digits).padStart(cfg.digits, "0");
}
const fldFmtCode = c => c.slice(0, Math.floor(c.length / 2)) + " " + c.slice(Math.floor(c.length / 2)); // "123 456", "1234 5678"

// Copy one field: secrets through copySecret (always cleared, ≤ 30 s), other values with the user's clipboard setting.
async function fldCopy(f, value) {
  if (isSecretField(f)) return copySecret(value, fldName(f));
  const sec = S().clipClear, ok = await window.atlas.copyText(value, sec);
  if (ok === false) return toast("Could not copy.", "error");
  toast(`Copied ${fldName(f)}${sec ? ` · clipboard clears in ${sec}s` : ""}`);
}

/* ---------- template chips (new cards) ---------- */
function wireTemplates(ctx) {
  const el = ctx.q("#tpl"), opts = [["", "Note", "note"], ...Object.entries(TEMPLATES).map(([k, t]) => [k, t.label, t.icon])];
  el.innerHTML = `<div class="fld-tpl" role="radiogroup" aria-label="Card type">${opts.map(([k, l, ic]) => { const on = (editing.template || "") === k; return `<button type="button" class="chip${on ? " on" : ""}" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-tpl="${esc(k)}">${ico(ic)}${esc(l)}</button>`; }).join("")}</div>`;
  const chips = [...el.querySelectorAll("[data-tpl]")];
  const sync = () => chips.forEach(b => { const on = b.dataset.tpl === (editing.template || ""); if (b.getAttribute("aria-checked") === String(on)) return; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); b.tabIndex = on ? 0 : -1; });
  // click / Enter / Space pick and move on to the first field; arrow keys pick and stay on the chips (radio behavior)
  const pick = (b, focusField) => {
    if (b.dataset.tpl !== (editing.template || "")) fldApplyTemplate(ctx, b.dataset.tpl);
    sync();
    if (focusField) (ctx.q("#fields .fld-row .fld-input") || ctx.q("#title"))?.focus();
  };
  chips.forEach((b, i) => {
    b.onclick = () => pick(b, true);
    b.onkeydown = e => {
      const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: chips.length - 1 }[e.key];
      if (j == null) return;
      e.preventDefault(); const nb = chips[(j + chips.length) % chips.length]; pick(nb, false); nb.focus();
    };
  });
  ctx.onChange(sync);
}
// Switch the working copy to template t: fields that have values stay, empty ones are swapped for t's fields; suggested color
// (only while the color is the default or the previous template's suggestion).
function fldApplyTemplate(ctx, t) {
  const prev = editing.template || "", gs = fldGroups(editing.fields), keep = gs[0].items.filter(fldHasValue), used = new Set();
  const sections = gs.slice(1).flatMap(g => [g.head, ...g.items]); // sections below are left as they are
  const fields = templateFields(t, { totp: !!S().totp }).map(nf => {
    const k = nf.key && keep.find(f => f.key === nf.key && !used.has(f)); if (k) { used.add(k); return k; }
    return nf;
  });
  editing.template = t;
  editing.fields = [...fields, ...keep.filter(f => !used.has(f)), ...sections];
  const cur = String(editing.color || "").toUpperCase();
  if (!cur || cur === "#6652B5" || (prev && cur === TEMPLATES[prev].color.toUpperCase())) {
    const c = t ? TEMPLATES[t].color : "#6652b5"; editing.color = c;
    ctx.wrap.syncColor?.();
  }
  ctx.wrap.fldRedraw?.();
  ctx.changed();
}

/* ---------- fields slot ---------- */
function wireFields(ctx) {
  const el = ctx.q("#fields");
  if (ctx.viewOnly) { renderFieldsView(el, editing); ctx.onClose(() => el._fldStop?.()); return; }
  fldWireEdit(ctx, el);
}
// Edit mode: per field a label input, a value input and tools (reveal, generate, move up/down, remove); then "Add field".
function fldWireEdit(ctx, el) {
  const orig = new Map((ctx.found?.fields || []).map(f => [f.id, f]));
  const revealed = new Map(); // field id → auto-hide timer
  const sig = () => JSON.stringify(editing.fields.map(f => [f.id, f.key, f.label, f.value, f.type]));
  let shown = "";
  const placeholder = f => (f.key && TEMPLATES[editing.template]?.fields.find(x => x.key === f.key)?.placeholder) || "";
  const row = (f, i, n) => {
    const secret = isSecretField(f), name = fldName(f), hint = f.type === "password" || f.type === "totp" ? "fldh-" + (++fldSeq) : "";
    const type = secret ? "password" : { email: "email", date: "date", month: "month" }[f.type] || "text";
    const attrs = ({ url: ` inputmode="url"`, number: ` inputmode="decimal"`, email: ` inputmode="email"` }[f.type] || "")
      + (secret || f.type === "url" || f.type === "email" ? ` spellcheck="false" autocapitalize="off" autocorrect="off"` : "");
    const tool = (act, label, icon, extra = "") => `<button type="button" class="icon-btn fld-btn" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ico(icon)}</button>`;
    const ph = placeholder(f);
    return `<div class="fld-row fld-t-${esc(f.type)}" data-fid="${esc(f.id)}" role="group" aria-label="${esc(name)}">`
      + `<input class="fld-label" data-f="label" maxlength="64" placeholder="${esc(FLD_TYPE_NAMES[f.type] || "Field name")}" aria-label="Field name" autocomplete="off" spellcheck="false">`
      + `<input class="fld-input" data-f="value" type="${type}" maxlength="10000" autocomplete="off" aria-label="${esc(name)}"${attrs}${ph ? ` placeholder="${esc(ph)}"` : ""}${hint ? ` aria-describedby="${hint}"` : ""}>`
      + `<span class="fld-tools">${secret ? tool("reveal", "Show " + name, "eye", `aria-pressed="false"`) : ""}${f.type === "password" ? tool("gen", "Generate password", "refresh") : ""}`
      + `${tool("up", `Move ${name} up`, "up", i === 0 ? "disabled" : "")}${tool("down", `Move ${name} down`, "down", i === n - 1 ? "disabled" : "")}${tool("rm", "Remove " + name, "trash")}</span>`
      + `${hint ? `<div class="fld-hint" id="${hint}"></div>` : ""}</div>`;
  };
  const secRow = (f, gi, total) => {
    const tool = (act, label, icon, extra = "") => `<button type="button" class="icon-btn fld-btn" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ico(icon)}</button>`;
    return `<div class="fld-row fld-sechead" data-fid="${esc(f.id)}" role="group" aria-label="Section">`
      + `<input class="fld-label" data-f="label" maxlength="64" placeholder="Section title, e.g. Account 2" aria-label="Section title" autocomplete="off" spellcheck="false">`
      + `<span class="fld-tools">${tool("up", "Move section up", "up", gi <= 1 ? "disabled" : "")}${tool("down", "Move section down", "down", gi >= total - 1 ? "disabled" : "")}${tool("rm", "Remove section", "trash")}</span></div>`;
  };
  const rowOf = n => n?.closest?.(".fld-row");
  const fieldOf = r => (r ? editing.fields.find(f => f.id === r.dataset.fid) : null);
  const hintFor = (r, f) => {
    const h = r.querySelector(".fld-hint"); if (!h) return;
    if (f.type === "password") {
      if (!f.value) { h.textContent = ""; delete h.dataset.l; return; }
      const s = strengthScore(f.value), l = strengthLabel(s);
      if (h.dataset.l !== l) { h.dataset.l = l; h.innerHTML = `<span class="fld-meter" aria-hidden="true"><i></i></span><span>Strength: ${esc(l)}</span>`; }
      h.querySelector("i").style.width = Math.max(6, s) + "%";
    } else h.textContent = f.value.trim() && !fldParseTotp(f.value) ? "Invalid 2FA secret" : "";
  };
  const setReveal = (r, on) => {
    const f = fieldOf(r), inp = r.querySelector(".fld-input"), b = r.querySelector('[data-act="reveal"]'); if (!f || !b) return;
    clearTimeout(revealed.get(f.id)); revealed.delete(f.id);
    inp.type = on ? "text" : "password";
    b.setAttribute("aria-pressed", on); b.innerHTML = ico(on ? "eyeOff" : "eye");
    const lab = (on ? "Hide " : "Show ") + fldName(f); b.setAttribute("aria-label", lab); b.title = lab;
    if (on) revealed.set(f.id, setTimeout(() => { if (r.isConnected) setReveal(r, false); }, fldOpts.hideMs));
  };
  const hideAll = () => el.querySelectorAll(".fld-row").forEach(r => { if (revealed.has(r.dataset.fid)) setReveal(r, false); });
  // focus after a redraw: [field id, selector in its row, fallback selector]
  const draw = focus => {
    const gs = fldGroups(editing.fields), addBtn = gid => `<button type="button" class="fld-add" data-g="${esc(gid)}" aria-haspopup="menu">${ico("plus")} Add field</button>`;
    el.innerHTML = gs.map((g, gi) => {
      const n = g.items.length, rows = n ? `<div class="fld-edit">${g.items.map((f, i) => row(f, i, n)).join("")}</div>` : "";
      return g.head ? `<div class="fld-sec" role="group">${secRow(g.head, gi, gs.length)}${rows}${addBtn(g.head.id)}</div>` : rows + addBtn("");
    }).join("") + `<button type="button" class="fld-add fld-addsec" aria-haspopup="menu">${ico("plus")} Add section</button>`;
    el.querySelectorAll(".fld-row").forEach(r => {
      const f = fieldOf(r); r.querySelector(".fld-label").value = f.label; const vi = r.querySelector(".fld-input"); if (vi) { vi.value = f.value; hintFor(r, f); } // values set as properties, never as attributes
      if (revealed.has(f.id)) setReveal(r, true);
    });
    shown = sig();
    if (!focus) return;
    const r = focus[0] && el.querySelector(`.fld-row[data-fid="${CSS.escape(focus[0])}"]`);
    let t = r?.querySelector(focus[1]);
    if (t?.disabled) t = r.querySelector(focus[1] === '[data-act="up"]' ? '[data-act="down"]' : '[data-act="up"]');
    (t && !t.disabled ? t : focus[2] ? el.querySelector(focus[2]) : null)?.focus();
  };
  ctx.wrap.fldRedraw = () => draw();
  const relabel = (r, f) => {
    const name = fldName(f); r.setAttribute("aria-label", name); r.querySelector(".fld-input")?.setAttribute("aria-label", name);
    const set = (act, lab) => { const b = r.querySelector(`[data-act="${act}"]`); if (b) { b.setAttribute("aria-label", lab); b.title = lab; } };
    const rb = r.querySelector('[data-act="reveal"]'); if (rb) set("reveal", (rb.getAttribute("aria-pressed") === "true" ? "Hide " : "Show ") + name);
    set("up", `Move ${name} up`); set("down", `Move ${name} down`); set("rm", "Remove " + name);
  };
  el.addEventListener("input", e => {
    const r = rowOf(e.target), f = fieldOf(r); if (!f) return;
    if (e.target.dataset.f === "label") { f.label = e.target.value.slice(0, 64); relabel(r, f); }
    else if (e.target.dataset.f === "value") {
      f.value = e.target.value.slice(0, 10000);
      const o = orig.get(f.id); f.changed = o && o.value === f.value ? o.changed : Date.now();
      hintFor(r, f);
      if (revealed.has(f.id)) setReveal(r, true); // typing keeps a revealed value visible for another 30 s
    } else return;
    shown = sig(); ctx.changed();
  });
  // Due auto-fill: a bank card's Expiry or an ID's Expires, once committed, fills an empty due date (month → its last day).
  el.addEventListener("change", e => {
    const f = fieldOf(rowOf(e.target)); if (!f || e.target.dataset.f !== "value" || editing.due) return;
    let due = "";
    if (f.key === "expiry" && f.type === "month" && FLD_MONTH.test(f.value)) due = `${f.value}-${String(new Date(+f.value.slice(0, 4), +f.value.slice(5, 7), 0).getDate()).padStart(2, "0")}`;
    else if (f.key === "expires" && f.type === "date" && validDue(f.value)) due = f.value;
    if (due) { editing.due = due; ctx.changed(); }
  });
  el.addEventListener("click", async e => {
    const add = e.target.closest(".fld-add"); if (add) return add.classList.contains("fld-addsec") ? addSecMenu(add) : addMenu(add);
    const b = e.target.closest("[data-act]"), r = rowOf(b), f = fieldOf(r); if (!b || !f) return;
    const i = editing.fields.indexOf(f), act = b.dataset.act;
    if (act === "reveal") setReveal(r, b.getAttribute("aria-pressed") !== "true");
    else if (act === "gen") {
      if (f.value && !await askToConfirm({ title: "Replace password?", text: "Replace this password with a new random one?", confirmLabel: "Replace", danger: false })) return;
      if (ctx.isClosed() || !r.isConnected) return;
      const inp = r.querySelector(".fld-input"); inp.value = generatePassword(20);
      inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
      setReveal(r, true); b.focus();
    } else if (act === "up" || act === "down") {
      const gs = fldGroups(editing.fields), d = act === "up" ? -1 : 1;
      if (f.type === "section") { // move the whole section (title + its fields) past its neighbor; the card's own fields stay first
        const gi = gs.findIndex(g => g.head === f), j = gi + d; if (j < 1 || j >= gs.length) return;
        [gs[gi], gs[j]] = [gs[j], gs[gi]];
      } else { // fields move only inside their own section
        const g = gs.find(x => x.items.includes(f)), k = g.items.indexOf(f), j = k + d; if (j < 0 || j >= g.items.length) return;
        [g.items[k], g.items[j]] = [g.items[j], g.items[k]];
      }
      editing.fields = fldFlat(gs);
      draw([f.id, `[data-act="${act}"]`]); ctx.changed();
    } else if (act === "rm" && f.type === "section") {
      const g = fldGroups(editing.fields).find(x => x.head === f), n = g.items.length;
      if (g.items.some(fldHasValue) && !await askToConfirm({ title: "Remove section?", text: `Remove “${fldName(f)}” and its ${n} field${n === 1 ? "" : "s"}?`, confirmLabel: "Remove" })) return;
      if (ctx.isClosed() || !el.isConnected) return;
      const gone = new Set([f, ...g.items]); editing.fields = editing.fields.filter(x => !gone.has(x));
      draw([null, null, ".fld-addsec"]); ctx.changed();
    } else if (act === "rm") {
      clearTimeout(revealed.get(f.id)); revealed.delete(f.id);
      editing.fields.splice(i, 1);
      const next = editing.fields[i] || editing.fields[i - 1];
      draw(next ? [next.id, '[data-act="rm"]'] : [null, null, ".fld-add"]); ctx.changed();
    }
  });
  const addMenu = btn => {
    const r = btn.getBoundingClientRect(), gid = btn.dataset.g || "";
    const dueRow = ctx.wrap.querySelector(".org-duef.hidden"); // the card's due date is off until added here
    const dueItem = dueRow ? [{ label: "Due date", icon: "calendar", run: () => {
      if (ctx.isClosed() || !dueRow.isConnected) return;
      dueRow.classList.remove("hidden"); const d = dueRow.querySelector("input"); d?.focus(); try { d?.showPicker?.(); } catch { /* needs a click in some builds */ }
    } }] : [];
    showMenu([...FLD_ADD.filter(([t]) => t !== "totp" || S().totp).map(([type, label, icon]) => ({ label, icon, run: () => {
      if (ctx.isClosed()) return;
      const f = { id: uid(), key: "", label: FLD_TYPE_NAMES[type], value: "", type, changed: 0 };
      editing.fields.splice(groupEnd(gid), 0, f); draw(); ctx.changed(); // at the end of the section whose button was used
      const inp = el.querySelector(`.fld-row[data-fid="${CSS.escape(f.id)}"] .fld-label`); inp?.focus(); inp?.select();
    } })), ...dueItem], r.left, r.bottom + 6, btn);
  };
  const groupEnd = gid => { let i = gid ? editing.fields.findIndex(x => x.id === gid) + 1 : 0; while (i < editing.fields.length && editing.fields[i].type !== "section") i++; return i; };
  // + Add section: a titled group (Account 2, Card 2 …), blank or pre-filled with a template's fields
  const addSecMenu = btn => {
    const r = btn.getBoundingClientRect();
    showMenu([{ head: "ADD A SECTION" }, { label: "Blank section", icon: "plus", run: () => addSection("") },
      ...Object.entries(TEMPLATES).map(([k, t]) => ({ label: t.label, icon: t.icon, run: () => addSection(k) }))], r.left, r.bottom + 6, btn);
  };
  const addSection = tpl => {
    if (ctx.isClosed()) return;
    const count = editing.fields.filter(f => f.type === "section").length;
    const sec = { id: uid(), key: "", label: tpl ? `${TEMPLATES[tpl].label} ${count + (editing.template === tpl ? 2 : 1)}` : `Section ${count + 1}`, value: "", type: "section", changed: 0 };
    editing.fields.push(sec, ...templateFields(tpl, { totp: !!S().totp }));
    draw(); ctx.changed();
    const inp = el.querySelector(`.fld-row[data-fid="${CSS.escape(sec.id)}"] .fld-label`); inp?.focus(); inp?.select();
  };
  // someone else replaced editing.fields (e.g. a draft restore): redraw, but never under the user's fingers
  ctx.onChange(() => { if (sig() !== shown && !el.contains(document.activeElement)) draw(); });
  addEventListener("blur", hideAll);
  const offLock = onLock(hideAll);
  ctx.onClose(() => { removeEventListener("blur", hideAll); offLock(); revealed.forEach(t => clearTimeout(t)); revealed.clear(); delete ctx.wrap.fldRedraw; });
  draw();
}

/* ---------- view mode ---------- */
// Read-only rows (label — value) into el; empty fields are left out. Live: Show (auto-hides), Copy, links through
// openExternal, 2FA codes. {preview: true} (history): masked, no buttons, no live codes. Calling it again on el replaces it.
function renderFieldsView(el, card, { preview = false } = {}) {
  el._fldStop?.();
  const list = fldShown(card?.fields);
  if (!list.length) { el.innerHTML = ""; return; }
  const cfgs = list.map(f => (f.type === "totp" && S().totp && !preview ? fldParseTotp(f.value) : null));
  const btn = (act, i, label, icon, extra = "") => `<button type="button" class="icon-btn fld-btn" data-act="${act}" data-i="${i}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ico(icon)}</button>`;
  el.innerHTML = `<dl class="fld-view${preview ? " fld-preview" : ""}">${list.map((f, i) => {
    if (f.type === "section") return `<div class="fld-vsec"><dt>${esc(fldName(f))}</dt></div>`;
    const name = fldName(f); let val, tools = "", note = "";
    if (cfgs[i]) {
      val = `<span class="fld-code" data-code="${i}">••• •••</span><svg class="fld-ring" data-ring="${i}" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><circle class="fld-ring-fg" cx="10" cy="10" r="8" pathLength="100"/></svg>`;
      tools = btn("code", i, `Copy code (${name})`, "copy");
    } else if (isSecretField(f)) {
      val = `<span class="fld-secret" data-val="${i}">${FLD_MASK}</span>`;
      if (!preview) tools = btn("show", i, "Show " + name, "eye", `aria-pressed="false"`) + btn("copy", i, "Copy " + name, "copy");
      if (f.type === "totp" && !preview) note = S().totp ? "Invalid 2FA secret" : "2FA codes are off in Settings";
    } else if (f.type === "url" && !preview && fldHref(f.value)) {
      val = `<button type="button" class="fld-link" data-act="open" data-i="${i}" title="Open link">${esc(f.value)}</button>`;
      tools = btn("copy", i, "Copy " + name, "copy");
    } else {
      val = `<span class="fld-text">${esc(fldDisplay(f))}</span>`;
      if (!preview) tools = btn("copy", i, "Copy " + name, "copy");
    }
    return `<div class="fld-vrow fld-t-${esc(f.type)}"><dt>${esc(name)}</dt><dd><span class="fld-v">${val}${note ? `<small class="fld-note">${esc(note)}</small>` : ""}</span>${tools ? `<span class="fld-tools">${tools}</span>` : ""}</dd></div>`;
  }).join("")}</dl>`;
  if (preview) return;
  const timers = new Map(), codes = new Map(), steps = new Map();
  let tick = 0, stopped = false;
  const setShown = (i, on) => {
    const v = el.querySelector(`[data-val="${i}"]`), b = el.querySelector(`[data-act="show"][data-i="${i}"]`); if (!v || !b) return;
    clearTimeout(timers.get(i)); timers.delete(i);
    v.textContent = on ? list[i].value : FLD_MASK; v.classList.toggle("shown", on);
    b.setAttribute("aria-pressed", on); b.innerHTML = ico(on ? "eyeOff" : "eye");
    const lab = (on ? "Hide " : "Show ") + fldName(list[i]); b.setAttribute("aria-label", lab); b.title = lab;
    if (on) timers.set(i, setTimeout(() => setShown(i, false), fldOpts.hideMs));
  };
  const hideAll = () => [...timers.keys()].forEach(i => setShown(i, false));
  const stop = () => {
    if (stopped) return; stopped = true; clearInterval(tick); hideAll(); removeEventListener("blur", hideAll); offLock();
    if (el._fldStop === stop) el._fldStop = null;
  };
  const offLock = onLock(stop);
  el._fldStop = stop;
  addEventListener("blur", hideAll);
  el.onclick = e => {
    const b = e.target.closest("[data-act]"); if (!b || !el.contains(b) || stopped) return;
    const i = +b.dataset.i, f = list[i]; if (!f) return;
    if (b.dataset.act === "show") setShown(i, b.getAttribute("aria-pressed") !== "true");
    else if (b.dataset.act === "copy") fldCopy(f, isSecretField(f) ? f.value : fldDisplay(f));
    else if (b.dataset.act === "open") openExternal(fldHref(f.value));
    else if (b.dataset.act === "code" && codes.get(i)) copySecret(codes.get(i), "2FA code");
  };
  // 2FA codes: the ring moves every second while the window is visible; a new code is made only when the time step changes.
  const totps = cfgs.map((c, i) => [i, c]).filter(([, c]) => c);
  if (!totps.length) return;
  const update = async () => {
    if (stopped) return; if (!el.isConnected) return stop();
    if (document.hidden) return;
    const now = Date.now() / 1000;
    for (const [i, cfg] of totps) {
      const left = cfg.period - (now % cfg.period), step = Math.floor(now / cfg.period), ring = el.querySelector(`[data-ring="${i}"]`);
      if (ring) { ring.style.setProperty("--fld-left", (left / cfg.period * 100).toFixed(2)); ring.classList.toggle("ending", left <= 5); }
      if (steps.get(i) === step) continue;
      steps.set(i, step);
      let code = ""; try { code = await fldTotpCode(cfg, now); } catch { code = ""; }
      if (stopped) return;
      const ce = el.querySelector(`[data-code="${i}"]`); if (!ce) continue;
      if (code) { codes.set(i, code); ce.textContent = fldFmtCode(code); } else { codes.delete(i); ce.textContent = "Invalid 2FA secret"; }
    }
  };
  tick = setInterval(update, 1000); update();
}

/* ---------- copy card text ---------- */
// Title, non-secret fields ("Label: value") and the note with redactions replaced by "[redacted]". Never secret values.
function cardCopyText(card) {
  const fields = fldShown(card?.fields).filter(f => f.type === "section" || !isSecretField(f)).map(f => (f.type === "section" ? `\n[${fldName(f)}]` : `${fldName(f)}: ${fldDisplay(f)}`));
  return [card?.title || "", fields.join("\n"), stripRedactions(card?.body || "", "[redacted]")].filter(Boolean).join("\n\n");
}

/* ---------- password health ---------- */
// Password fields of live (non-trashed) cards. Weak = the meter's "Weak"; reused = the same value in another password field;
// old = unchanged for over 365 days. Values are compared in memory only and never shown.
function fldHealth(now = Date.now()) {
  const items = [], counts = new Map();
  for (const { c, b } of allCards()) for (const f of c.fields) if (f.type === "password" && f.value) { items.push({ c, b, f }); counts.set(f.value, (counts.get(f.value) || 0) + 1); }
  for (const it of items) {
    it.weak = strengthLabel(strengthScore(it.f.value)) === "Weak";
    it.reused = counts.get(it.f.value) - 1; // how many other password fields share it
    it.old = !!it.f.changed && now - it.f.changed > 365 * 864e5;
  }
  return items;
}
function showPasswordHealth() {
  if (!data) return;
  const items = fldHealth(), issues = items.filter(x => x.weak || x.reused || x.old), count = k => items.filter(x => x[k]).length;
  const score = x => !!x.weak + !!x.reused + !!x.old;
  issues.sort((a, b) => score(b) - score(a) || (a.c.title || "").localeCompare(b.c.title || "", undefined, { sensitivity: "base" }));
  const chip = (k, label) => `<span class="chip${count(k) ? " fld-c-" + k : ""}">${count(k)} ${label}</span>`;
  const summary = items.length ? `<div class="fld-sum"><span class="chip">${ico("key")}${items.length} password${items.length === 1 ? "" : "s"}</span>${chip("weak", "weak")}${chip("reused", "reused")}${chip("old", "old")}</div>` : "";
  const body = !items.length ? `<p class="fld-empty">No passwords saved yet.</p>`
    : !issues.length ? `<p class="fld-empty fld-ok">${ico("shieldCheck")} No issues found.</p>`
    : `<div class="fld-issues">${issues.map((x, i) => {
      const title = x.c.title || "Untitled card";
      const chips = (x.weak ? `<span class="badge overdue">Weak</span>` : "")
        + (x.reused ? `<span class="badge soon" title="Same password as ${x.reused} other field${x.reused === 1 ? "" : "s"}">Reused</span>` : "")
        + (x.old ? `<span class="badge" title="Last changed ${esc(fmtDate(x.f.changed))}">Old</span>` : "");
      return `<div class="list-row fld-issue" role="group" aria-label="${esc(title)}"><div class="list-main"><b class="pv">${esc(title)}</b><small><span class="pv">${esc(x.b.name)}</span> · ${esc(fldName(x.f))}</small></div><span class="fld-badges">${chips}</span><button type="button" class="secondary fld-open" data-open="${i}" aria-label="Open ${esc(title)}">Open</button></div>`;
    }).join("")}</div>`;
  const wrap = modal(`<h2 id="fld-ht">Password health</h2><p>Weak, reused and old passwords. They are checked on this computer and never shown here.</p>${summary}${body}<div class="dialog-actions"><button class="primary" id="fldHdone">Done</button></div>`, { dialogCls: "fld-health" });
  wrap.querySelector(".dialog").setAttribute("aria-labelledby", "fld-ht");
  wrap.querySelector("#fldHdone").onclick = () => closeLayer(wrap);
  wrap.querySelectorAll("[data-open]").forEach(b => b.onclick = () => {
    const x = issues[+b.dataset.open]; closeLayer(wrap);
    if (!data || !data.boards.includes(x.b) || !x.b.cards.includes(x.c)) return;
    if (boardId !== x.b.id) { boardId = x.b.id; if (view?.type === "board") { renderNav(); renderCards(false); } }
    openCard(x.c.id, false);
  });
  (wrap.querySelector("[data-open]") || wrap.querySelector("#fldHdone")).focus();
}
