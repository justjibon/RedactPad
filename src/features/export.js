/* RedactPad 2.0 — export and secure share (Track C3). */

const expMask = "••••••••";
// "YYYY-MM" → "MM/YY", "YYYY-MM-DD" → "Mar 12, 2027"; secrets masked unless included
function expFieldValue(f, secrets) {
  if (isSecretField(f) && !secrets) return expMask;
  if (f.type === "month" && /^\d{4}-\d{2}$/.test(f.value)) return f.value.slice(5) + "/" + f.value.slice(2, 4);
  if (f.type === "date" && validDue(f.value)) return fmtDate(f.value);
  return f.value;
}
// ||hidden|| → hidden (export with "Black out redacted text" off)
function expUnwrap(text) {
  let out = "", at = 0;
  for (const [s, e, is, ie] of redactRanges(text)) { out += text.slice(at, s) + text.slice(is, ie); at = e; }
  return out + text.slice(at);
}
const expBody = (text, blackout) => (blackout ? stripRedactions(text || "", "██████") : expUnwrap(text || ""));
const expFields = card => (typeof fldShown === "function" ? fldShown(card.fields) : (card.fields || []).filter(f => String(f.value ?? "").trim()));

// Markdown export (pure): # Title, due line, tags line, fields, note, attachment names.
function expMarkdown(card, { secrets = false, blackout = true } = {}) {
  const out = ["# " + (String(card.title || "").trim() || "Untitled card")], info = [];
  if (card.due) info.push("Due: " + fmtDate(card.due));
  if (info.length) out.push("", info.join("  \n"));
  const fields = expFields(card);
  if (fields.length) out.push("", ...fields.map(f => (f.type === "section" ? `\n### ${f.label || "Section"}` : `- **${f.label || "Field"}:** ${expFieldValue(f, secrets)}`)));
  const body = expBody(card.body, blackout);
  if (body.trim()) out.push("", body);
  if (card.attachments?.length) out.push("", "Attachments: " + card.attachments.map(a => a.name).join(", "));
  return out.join("\n") + "\n";
}

// PDF export: one standalone HTML page (light theme, inline styles, no scripts, nothing remote) that main prints to PDF.
const expPdfCSS = `@page{size:A4;margin:18mm 16mm}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#1f2230;font:10.5pt/1.55 "Segoe UI",system-ui,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1{font-size:19pt;line-height:1.25;margin:0 0 4pt;overflow-wrap:anywhere}
.meta{color:#5f6475;font-size:9.5pt;margin:0 0 14pt}
.fields{border-collapse:collapse;width:100%;margin:0 0 16pt;font-size:10pt}
.fields th{text-align:left;font-weight:600;color:#5f6475;width:32%;padding:5pt 12pt 5pt 0;vertical-align:top;border-bottom:1px solid #e6e7ed}
.fields td{padding:5pt 0;border-bottom:1px solid #e6e7ed;overflow-wrap:anywhere;white-space:pre-wrap}
.note{overflow-wrap:anywhere}
.note p,.note li,.note blockquote,.note pre{margin:0 0 3pt}
.note p{white-space:pre-wrap}
.note h1,.note h2,.note h3{margin:10pt 0 4pt;line-height:1.3}.note h1{font-size:15pt}.note h2{font-size:13pt}.note h3{font-size:11.5pt}
.note ul,.note ol{margin:0 0 3pt;padding-left:18pt}
.note blockquote{border-left:3px solid #d6d9e3;padding-left:9pt;color:#4a4f60}
.note code,.note pre{font-family:Consolas,"Courier New",monospace;font-size:9.5pt;background:#f1f2f6;border-radius:3px}
.note code{padding:0 3pt}.note pre{padding:6pt 8pt;white-space:pre-wrap}
.note hr{border:0;border-top:1px solid #d6d9e3;margin:8pt 0}
.note input[type=checkbox]{margin:0 5pt 0 0;vertical-align:-1pt}
.atts{margin:16pt 0 0;font-size:10pt;color:#4a4f60;overflow-wrap:anywhere}
footer{margin-top:22pt;padding-top:6pt;border-top:1px solid #e6e7ed;color:#8a8e9c;font-size:8pt}`;
function expPdfHTML(card, { secrets = false, blackout = true } = {}) {
  const title = String(card.title || "").trim() || "Untitled card", info = [];
  if (card.due) info.push("Due " + fmtDate(card.due));
  const fields = expFields(card);
  // "Black out" off: the hidden text is printed as plain text, so the renderer gets the note without redaction markers
  const note = card.body?.trim() ? renderNoteHTML(blackout ? card.body : expUnwrap(card.body), { forExport: true, blackout }) : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${expPdfCSS}</style></head><body>
<h1>${esc(title)}</h1>${info.length ? `<p class="meta">${esc(info.join(" · "))}</p>` : ""}
${fields.length ? `<table class="fields">${fields.map(f => (f.type === "section" ? `<tr><th colspan="2" style="padding-top:14pt;color:#1b1d2a;width:auto">${esc(f.label || "Section")}</th></tr>` : `<tr><th>${esc(f.label || "Field")}</th><td>${esc(expFieldValue(f, secrets))}</td></tr>`)).join("")}</table>` : ""}
${note ? `<div class="note">${note}</div>` : ""}
${card.attachments?.length ? `<p class="atts"><b>Attachments:</b> ${esc(card.attachments.map(a => a.name).join(", "))}</p>` : ""}
<footer>Exported from RedactPad on ${esc(fmtDate(Date.now()))}</footer>
</body></html>`;
}

const expOpt = (id, title, help, on) => `<label class="exp-opt" for="${id}"><input type="checkbox" id="${id}" ${on ? "checked" : ""} aria-describedby="${id}-h"><span><b>${esc(title)}</b><small id="${id}-h">${esc(help)}</small></span></label>`;
const expBase = file => String(file || "").split(/[\\/]/).pop();

// Export one card as Markdown ("md") or PDF ("pdf") after an unencrypted-file warning.
function showExport(card, format) {
  if (!data || !card) return;
  const pdf = format === "pdf", e = epoch;
  const hasSecrets = expFields(card).some(isSecretField), hasRedactions = redactRanges(card.body || "").length > 0;
  const wrap = modal(`<h2 id="ex-t">${pdf ? "Export as PDF" : "Export as Markdown"}</h2>
    <p class="exp-warn" id="ex-d">${ico("alert")}<span>The exported file is not encrypted. Anyone with the file can read it.</span></p>
    <div class="exp-opts">${hasSecrets ? expOpt("exSecrets", "Include secret fields", "Passwords, PINs and 2FA secrets. When off, they show as ••••••••.", false) : ""}${hasRedactions ? expOpt("exBlack", "Black out redacted text", "Each hidden part becomes ██████.", true) : ""}</div>
    <div class="dialog-error" id="exErr" role="alert"></div>
    <div class="dialog-actions"><button type="button" class="secondary" id="exCancel">Cancel</button><button type="button" class="primary" id="exGo">${ico("download")} Export…</button></div>`, { dialogCls: "exp-dialog" });
  const q = s => wrap.querySelector(s), sec = wrap.querySelector("section");
  sec.setAttribute("aria-labelledby", "ex-t"); sec.setAttribute("aria-describedby", "ex-d");
  q("#exCancel").onclick = () => closeLayer(wrap);
  const go = q("#exGo");
  go.onclick = async () => {
    const opts = { secrets: !!q("#exSecrets")?.checked, blackout: q("#exBlack") ? q("#exBlack").checked : true };
    const content = pdf ? expPdfHTML(card, opts) : expMarkdown(card, opts);
    go.disabled = true; go.innerHTML = `<span class="spinner"></span> Exporting…`; q("#exErr").textContent = "";
    let r;
    try { r = await window.atlas.exportCard({ format: pdf ? "pdf" : "md", name: String(card.title || "").trim() || "Untitled card", content }); }
    catch (err) { r = { ok: false, error: err?.message || String(err) }; }
    if (!live(e) || !wrap.isConnected) return;
    go.disabled = false; go.innerHTML = `${ico("download")} Export…`;
    if (r?.ok) { closeLayer(wrap); toast(`Exported to “${expBase(r.file) || (pdf ? "PDF" : "Markdown")}”`); }
    else if (!r?.canceled) q("#exErr").textContent = "Could not export: " + (r?.error || "unknown error");
  };
  go.focus();
}

/* ---------- secure share (F17) ---------- */
const expAlphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // lowercase letters and digits without look-alikes (i l o 0 1)
// readable passphrase: 5 groups of 4, e.g. "k7mq-x3vd-9hte-wq2p-rb6n" (about 99 bits)
function expPassphrase() {
  const out = [], buf = new Uint8Array(32), lim = 256 - (256 % expAlphabet.length);
  while (out.length < 20) { crypto.getRandomValues(buf); for (const n of buf) if (n < lim && out.length < 20) out.push(expAlphabet[n % expAlphabet.length]); }
  return out.join("").match(/.{4}/g).join("-");
}
const expIsTotp = f => f.type === "totp";
const expIsSecret = f => isSecretField(f) && !expIsTotp(f);
// The card as it goes into the share file, filtered by the dialog's options (pure).
function expShareCard(card, { secrets = true, totp = false, blackout = true, attachments = true } = {}) {
  return {
    title: String(card.title || ""), body: blackout ? stripRedactions(card.body || "", "██████") : String(card.body || ""),
    color: card.color, template: card.template || "",
    fields: (card.fields || []).filter(f => (secrets || !expIsSecret(f)) && (totp || !expIsTotp(f))).map(f => ({ key: f.key || "", label: f.label, value: f.value, type: f.type })),
    tags: [...(card.tags || [])], due: card.due || "",
    attachments: attachments ? (card.attachments || []).map(a => ({ id: a.id, name: a.name, size: a.size, mime: a.mime })) : []
  };
}
const expCount = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Create a password-protected .rpshare file for one card.
function showShare(card) {
  if (!data || !card) return;
  const e = epoch, filled = expFields(card);
  const nSecret = filled.filter(expIsSecret).length, nTotp = filled.filter(expIsTotp).length, nAtt = (card.attachments || []).length;
  const hasRedactions = redactRanges(card.body || "").length > 0;
  const wrap = modal(`<h2 id="sh-t">Share securely</h2>
    <p id="sh-d">Creates a password-protected .rpshare file. Send the file and tell the password separately (for example by phone). The recipient opens it in RedactPad 2.0 with Settings → Import → Shared card.</p>
    <p class="exp-includes" id="shInc" aria-live="polite"></p>
    <div class="exp-opts">${nSecret ? expOpt("shSecrets", "Include secret fields", "Passwords, PINs, card numbers and other hidden fields.", true) : ""}${nTotp ? expOpt("shTotp", "Include 2FA secrets", "Anyone with the file and the password could create your 2FA codes.", false) : ""}${hasRedactions ? expOpt("shBlack", "Black out redacted text", "Each hidden part becomes ██████, so the recipient can't reveal it.", true) : ""}${nAtt ? expOpt("shAtts", "Include attachments", "Attached files go into the share file, encrypted.", true) : ""}</div>
    <label class="dialog-label" for="shPw">Password for the file</label>
    <div class="exp-pw"><input type="password" id="shPw" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="shHint">
      <button type="button" class="icon-btn" id="shShow" aria-pressed="false" aria-label="Show password" title="Show password">${ico("eye")}</button>
      <button type="button" class="icon-btn" id="shCopy" aria-label="Copy password" title="Copy password">${ico("copy")}</button>
      <button type="button" class="icon-btn" id="shNew" aria-label="New passphrase" title="New passphrase">${ico("refresh")}</button></div>
    ${strengthHTML()}
    <div class="dialog-error" id="shErr" role="alert"></div>
    <div class="dialog-actions"><button type="button" class="secondary" id="shCancel">Cancel</button><button type="button" class="primary" id="shGo">${ico("send")} Save share file…</button></div>`, { dialogCls: "exp-dialog exp-share" });
  const q = s => wrap.querySelector(s), sec = wrap.querySelector("section"), pw = q("#shPw"), go = q("#shGo");
  sec.setAttribute("aria-labelledby", "sh-t"); sec.setAttribute("aria-describedby", "sh-d");
  q(".strength small").id = "shHint";
  const opts = () => ({ secrets: q("#shSecrets") ? q("#shSecrets").checked : true, totp: !!q("#shTotp")?.checked, blackout: q("#shBlack") ? q("#shBlack").checked : true, attachments: q("#shAtts") ? q("#shAtts").checked : true });
  const counts = () => {
    const o = opts(), parts = [];
    if (o.secrets && nSecret) parts.push(expCount(nSecret, "secret field", "secret fields"));
    if (o.totp && nTotp) parts.push(expCount(nTotp, "2FA secret", "2FA secrets"));
    if (o.attachments && nAtt) parts.push(expCount(nAtt, "attachment", "attachments"));
    q("#shInc").innerHTML = parts.length ? `${ico("shield")}<span>This share includes: <b>${esc(parts.join(", "))}</b></span>` : `${ico("shield")}<span>This share includes no secret fields, 2FA secrets or attachments.</span>`;
  };
  wrap.querySelectorAll(".exp-opt input").forEach(x => x.addEventListener("change", counts));
  counts();
  const strongEnough = () => pw.value.length >= 10 && strengthScore(pw.value) >= 65; // "Good" or better
  const check = () => { go.disabled = !strongEnough(); q("#shErr").textContent = pw.value && !strongEnough() ? "Use a stronger password: Good or better, at least 10 characters." : ""; };
  pw.value = expPassphrase();
  wireStrength(pw, wrap);
  pw.addEventListener("input", check); check();
  const setShown = on => { pw.type = on ? "text" : "password"; const b = q("#shShow"); b.setAttribute("aria-pressed", on); b.innerHTML = ico(on ? "eyeOff" : "eye"); b.setAttribute("aria-label", on ? "Hide password" : "Show password"); b.title = on ? "Hide password" : "Show password"; };
  q("#shShow").onclick = () => setShown(pw.type === "password");
  q("#shCopy").onclick = () => { if (pw.value) copySecret(pw.value, "password"); };
  q("#shNew").onclick = () => { pw.value = expPassphrase(); pw.dispatchEvent(new Event("input")); };
  q("#shCancel").onclick = () => closeLayer(wrap);
  go.onclick = async () => {
    if (!strongEnough()) { check(); pw.focus(); return; }
    go.disabled = true; go.innerHTML = `<span class="spinner"></span> Saving…`; q("#shErr").textContent = "";
    let r;
    try { r = await window.atlas.exportShare(expShareCard(card, opts()), pw.value); }
    catch (err) { r = { ok: false, error: err?.message || String(err) }; }
    if (!live(e) || !wrap.isConnected) return;
    go.disabled = false; go.innerHTML = `${ico("send")} Save share file…`;
    if (r?.ok) { closeLayer(wrap); toast("Share file saved"); }
    else if (!r?.canceled) q("#shErr").textContent = r?.error || "Could not save the share file.";
  };
  go.focus();
}
