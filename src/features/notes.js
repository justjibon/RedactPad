/* RedactPad 2.0 — notes (Track C2): formatted view (headings, bold, lists, clickable links, tickable checklists),
   inline redaction (||hidden text||, Ctrl+Shift+R) and the view side of the in-card find (core wireFind).

   Renderer rules (spec F10): each RAW line is tokenized on its own; every text run goes through esc() exactly once; no regex
   ever runs over generated HTML; linear time. Redactions come first, from the core redactRanges() (single source of truth, so
   what the view hides is exactly what copy and export strip) and are atomic tokens everywhere, even in code. Attribute values
   are fixed strings except data-line (integer), data-href (safeUrl-valid only) and the redaction's character count. */

Object.assign(ICONS, {
  noteBold: "M7 4h6.5a4 4 0 0 1 0 8H7zM7 12h7.5a4 4 0 0 1 0 8H7z",
  noteItalic: "M19 4h-9M14 20H5M15 4 9 20",
  noteStrike: "M16 4H9a3 3 0 0 0-2.8 4M14 12a4 4 0 0 1 0 8H6M4 12h16",
  noteCode: "M16 18l6-6-6-6M8 6l-6 6 6 6",
  noteHeading: "M6 4v16M18 4v16M6 12h12",
  noteList: "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01",
  noteChain: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"
});

/* ---------- tokenizer ---------- */
const NOTE_ESCAPABLE = "*_`|~#";
const NOTE_RED = "￼"; // stands for a whole ||redaction|| while a line is scanned (acts like a letter)
const noteWS = c => c !== undefined && /\s/.test(c);
const noteOpenOK = p => p === undefined || /\s/.test(p) || "([{'".includes(p); // char before an opening marker
const noteCloseOK = n => n === undefined || /\s/.test(n) || ".,;:!?)]}'".includes(n); // char after a closing marker
const noteUrlOK = p => p === undefined || /\s/.test(p) || "([{'\"<".includes(p); // char before a bare URL

// Tokens over V[a, b): [0, s, e] literal text · [1, k] redaction k of the line · [2, tag] open · [3, tag] close · [4, href] link · [5] end link.
// level 2: full inline formatting · 1: links only (Formatted notes off) · 0: literal (inside a ``` block).
function noteInline(V, red, a, b, level) {
  const out = [], at = k => (k < a || k >= b ? undefined : V[k]), isRed = k => !!red && red[k] > 0;
  let i = a, t = a, ticks = null, tp = 0, lk = null, memoJ = -1, memoHref = null;
  const stack = [], byKey = {};
  const flush = end => { if (end > t) out.push([0, t, end]); };
  const lit = (s, e) => { for (let k = s; k < e; k++) if (isRed(k)) { if (k > s) out.push([0, s, k]); out.push([1, red[k] - 1]); s = k + 1; } if (e > s) out.push([0, s, e]); };
  while (i < b) {
    const c = V[i];
    if (isRed(i)) { flush(i); out.push([1, red[i] - 1]); t = ++i; continue; }
    if (level === 0) { i++; continue; }
    const prev = at(i - 1);
    if (level === 2 && c === "\\" && i + 1 < b && !isRed(i + 1) && noteEscapes(V, i, a, b)) { flush(i); out.push([0, i + 1, i + 2]); i += 2; t = i; continue; }
    // bare URL: detected first, nothing is parsed inside it
    if ((c === "h" || c === "H" || c === "m" || c === "M") && noteUrlOK(prev)) {
      const head = V.slice(i, i + 8).toLowerCase(), pre = head.startsWith("https://") ? 8 : head.startsWith("http://") || head.startsWith("mailto:") ? 7 : 0;
      if (pre) {
        let e = i; while (e < b && !isRed(e) && !noteWS(V[e])) e++;
        let open = 0, close = 0; for (let k = i; k < e; k++) { if (V[k] === "(") open++; else if (V[k] === ")") close++; }
        for (;;) {
          const l = V[e - 1];
          if (".,;:!?'\"*_~>]".includes(l)) e--;
          else if (l === ")" && close > open) { e--; close--; }
          else break;
        }
        const href = e - i > pre ? safeUrl(V.slice(i, e)) : null;
        if (href) { flush(i); out.push([4, href], [0, i, e], [5]); i = t = e; continue; }
        i = Math.max(e, i + 1); continue; // not a valid link: it stays literal, and nothing is parsed inside it either
      }
    }
    if (level !== 2) { i++; continue; }
    // [label](url): the label is plain text
    if (c === "[" && noteOpenOK(prev)) {
      if (!lk) lk = noteLinkTables(V, red, a, b);
      const j = lk.bp[i + 1 - a];
      if (j > i + 1 && lk.lb[i + 1 - a] > j - 1) {
        const k = lk.rp[j + 2 - a];
        if (k > j + 2 && lk.ws[j + 2 - a] > k && lk.rd[i + 1 - a] > k && noteCloseOK(at(k + 1))) {
          if (memoJ !== j) { memoJ = j; memoHref = safeUrl(V.slice(j + 2, k)); }
          if (memoHref) {
            flush(i); out.push([4, memoHref]);
            out.push([0, i + 1, j], [5]); i = t = k + 1; continue;
          }
        }
      }
      i++; continue;
    }
    // `code` (opaque: no formatting or links inside; redactions stay hidden)
    if (c === "`") {
      const nx = at(i + 1);
      if (noteOpenOK(prev) && nx !== undefined && !noteWS(nx) && nx !== "`") {
        if (!ticks) { ticks = []; for (let k = a + 1; k < b; k++) if (V[k] === "`" && !noteWS(V[k - 1]) && noteCloseOK(at(k + 1))) ticks.push(k); }
        while (tp < ticks.length && ticks[tp] < i + 2) tp++;
        if (tp < ticks.length) { const k = ticks[tp]; flush(i); out.push([2, "code"]); lit(i + 1, k); out.push([3, "code"]); i = t = k + 1; continue; }
      }
      i++; continue;
    }
    // **strong**, *em*, _em_, ~~strike~~ (a marker can't sit next to the same character: __init__ and ***x*** stay literal)
    if (c === "*" || c === "_" || (c === "~" && V[i + 1] === "~")) {
      const len = c === "~" || (c === "*" && V[i + 1] === "*") ? 2 : 1, key = c + len, nx = at(i + len);
      const canOpen = noteOpenOK(prev) && nx !== undefined && !noteWS(nx) && nx !== c;
      const canClose = prev !== undefined && !noteWS(prev) && prev !== c && noteCloseOK(nx);
      const mine = byKey[key];
      if (canClose && mine?.length && stack[mine.at(-1)].end < i) {
        const j = mine.pop(), tag = c === "~" ? "s" : len === 2 ? "strong" : "em";
        while (stack.length - 1 > j) byKey[stack.pop().key].pop(); // openers in between stay literal
        out[stack.pop().tok] = [2, tag]; flush(i); out.push([3, tag]); i += len; t = i; continue;
      }
      if (canOpen) { flush(i); (byKey[key] ||= []).push(stack.length); stack.push({ key, tok: out.length, end: i + len }); out.push([0, i, i + len]); i += len; t = i; continue; }
      i += len; continue;
    }
    i++;
  }
  flush(b);
  return out;
}
// A backslash hides itself only where the character after it would otherwise act as a marker (\*not em\*, \# at line start);
// everywhere else it is shown as typed, so Windows paths (\\server\share) and passwords with backslashes keep their meaning.
function noteEscapes(V, i, a, b) {
  const c = V[i + 1]; if (!NOTE_ESCAPABLE.includes(c)) return false;
  const p = i > a ? V[i - 1] : undefined, n = i + 2 < b ? V[i + 2] : undefined;
  if (c === "#") return i === a;
  if (c === "|" || c === "~") return p === c || n === c;
  return (noteOpenOK(p) && n !== undefined && !noteWS(n)) || (p !== undefined && !noteWS(p) && noteCloseOK(n)); // * _ `
}
// Lookup tables for [label](url), so a line full of "[" stays linear: next "](", next "[", next ")", next whitespace, next redaction.
function noteLinkTables(V, red, a, b) {
  const n = b - a + 3, bp = new Int32Array(n), lb = new Int32Array(n), rp = new Int32Array(n), ws = new Int32Array(n), rd = new Int32Array(n);
  const END = 0x7fffffff; let nbp = -1, nlb = END, nrp = -1, nws = END, nrd = END;
  for (let k = b + 2; k >= a; k--) {
    if (k < b) {
      const c = V[k];
      if (c === "]" && k + 1 < b && V[k + 1] === "(") nbp = k;
      if (c === "[") nlb = k;
      if (c === ")") nrp = k;
      if (/\s/.test(c)) nws = k;
      if (red && red[k] > 0) nrd = k;
    }
    const x = k - a; bp[x] = nbp; lb[x] = nlb; rp[x] = nrp; ws[x] = nws; rd[x] = nrd;
  }
  return { bp, lb, rp, ws, rd };
}
const noteUnescape = s => s.replace(/\\([|\\])/g, "$1"); // the text a redaction shows (\| and \\ are its only escapes)
const noteIndent = ws => { const n = Math.min(4, Math.floor(ws.replace(/\t/g, "    ").length / 2)); return n ? " note-l" + n : ""; };

/* ---------- renderer ----------
   noteRender(text, {formatted, mode: "view"|"preview"|"export", blackout, locked}) → {html, blocks, reds}
   blocks[line] = {text, chunks: [{o, n, r, d, x}], line}: the searchable text of each line block (visible text plus the text of
   hidden redactions) and how it maps back: r = raw offset in the note, d = redaction index (-1: visible text), x = offset in it. */
function noteRender(text, o = {}) {
  const s = String(text ?? "").replace(/\0/g, "�"), mode = o.mode || "preview", view = mode === "view", ex = mode === "export";
  const fmt = o.formatted ?? S().formatted !== false;
  const all = redactRanges(s), reds = [], blocks = [];
  let html = "", list = false, fence = false, pos = 0, line = 0, rp = 0;
  for (;;) {
    let eol = s.indexOf("\n", pos); if (eol < 0) eol = s.length;
    const L = s.slice(pos, eol), lr = [];
    while (rp < all.length && all[rp][0] < eol) lr.push(all[rp++]);
    // V: the line with each redaction replaced by one NOTE_RED placeholder; map: V index → raw index in the line
    let V = L, red = null, map = null;
    if (lr.length) {
      let v = "", at = 0; const m = [], marks = [];
      for (const [a, b] of lr) { for (let x = at; x < a - pos; x++) m.push(x); v += L.slice(at, a - pos); marks.push(v.length); m.push(a - pos); v += NOTE_RED; at = b - pos; }
      for (let x = at; x <= L.length; x++) m.push(x);
      V = v + L.slice(at); map = Int32Array.from(m); red = new Int32Array(V.length); marks.forEach((p, k) => { red[p] = k + 1; });
    }
    // block kind (spec F10: one block per source line)
    let kind = "p", cs = 0, checked = false, level = fmt ? 2 : 1, tag = "p", cls = "";
    if (fmt) {
      let m;
      if (L.startsWith("```")) { fence = !fence; kind = "fence"; cs = 3; level = 0; }
      else if (fence) { kind = "pre"; level = 0; }
      else if ((m = /^(#{1,3}) /.exec(L))) { kind = "h"; cs = m[1].length + 1; tag = "h" + (m[1].length + 1); }
      else if ((m = /^(\s*)[-*] \[([ xX])\] /.exec(L))) { kind = "check"; cs = m[0].length; checked = m[2] !== " "; cls = noteIndent(m[1]); }
      else if ((m = /^(\s*)[-*] /.exec(L))) { kind = "li"; cs = m[0].length; cls = noteIndent(m[1]); }
      else if ((m = /^(\s*)\d{1,9}\. /.exec(L))) { kind = "num"; cs = m[1].length; cls = noteIndent(m[1]); } // the number stays in the text
      else if (/^---\s*$/.test(L)) kind = "hr";
      else if (L[0] === ">" && (L.length === 1 || L[1] === " ")) { kind = "q"; cs = Math.min(2, L.length); }
    }
    const isList = kind === "check" || kind === "li" || kind === "num";
    if (isList && !list) { html += `<ul class="note-list">`; list = true; }
    else if (!isList && list) { html += "</ul>"; list = false; }
    // inline content
    const toks = kind === "hr" ? [] : noteInline(V, red, cs, V.length, level);
    const chunks = [], rawAt = x => pos + (map ? map[x] : x);
    let body = "", off = 0, label = "", href = "";
    for (const tk of toks) {
      if (tk[0] === 0) {
        const piece = V.slice(tk[1], tk[2]); body += esc(piece);
        if (view) chunks.push({ o: off, n: piece.length, r: rawAt(tk[1]), d: -1, x: 0 });
        off += piece.length; if (href) label += piece;
      } else if (tk[0] === 1) {
        const [, , ia, ib] = lr[tk[1]], inner = s.slice(ia, ib), shown = noteUnescape(inner), gi = reds.length;
        if (view) reds.push(shown);
        if (ex) body += o.blackout === false ? `<span class="note-unredacted">${esc(shown)}</span>` : `<span class="note-black">██████</span>`;
        else {
          const n = [...shown].length, w = n <= 3 ? 1 : n <= 6 ? 2 : n <= 10 ? 3 : n <= 16 ? 4 : n <= 24 ? 5 : 6;
          body += view ? `<button type="button" class="note-redact note-w${w}" aria-expanded="false" aria-label="Hidden text, ${n} character${n === 1 ? "" : "s"}. Show"></button>`
            : `<span class="note-redact note-w${w}" role="img" aria-label="Hidden text"></span>`;
        }
        if (view) { // sub-chunks, so offsets inside the redaction map to raw offsets despite its \| and \\ escapes
          let x = 0, r = ia;
          while (r < ib) {
            const st = { o: off + x, n: 0, r, d: gi, x };
            while (r < ib && !(s[r] === "\\" && (s[r + 1] === "|" || s[r + 1] === "\\") && r + 1 < ib)) { r++; st.n++; }
            if (st.n) { chunks.push(st); x += st.n; }
            if (r < ib) { chunks.push({ o: off + x, n: 1, r: r + 1, d: gi, x }); x++; r += 2; }
          }
          off += x;
        }
      } else if (tk[0] === 2) body += tk[1] === "code" ? `<code class="note-code">` : `<${tk[1]}>`;
      else if (tk[0] === 3) body += `</${tk[1]}>`;
      else if (tk[0] === 4) { href = tk[1]; label = ""; body += view ? `<button type="button" class="note-link" data-href="${esc(href)}">` : `<span class="note-link">`; }
      else { body += view ? "</button>" : "</span>"; if (ex && safeUrl(label) !== href && safeUrl("mailto:" + label) !== href) body += ` <span class="note-url">(${esc(href)})</span>`; href = ""; }
    }
    if (view) { let t = ""; for (const c of chunks) t += c.d < 0 ? s.substr(c.r, c.n) : reds[c.d].substr(c.x, c.n); blocks.push({ text: t, chunks, line }); }
    // block markup
    const dl = ` data-line="${line}"`;
    if (kind === "hr") html += `<hr class="note-hr"${dl}>`;
    else if (kind === "fence") html += `<div class="note-fence"${dl}>${body}</div>`;
    else if (kind === "pre") html += `<div class="note-pre"${dl}${ex ? ` style="font-family:Consolas,monospace;white-space:pre-wrap"` : ""}>${body || "<br>"}</div>`;
    else if (kind === "check") html += `<li class="note-check${checked ? " note-done" : ""}${cls}"${dl}${ex ? ` style="list-style:none"` : ""}><label class="note-cl"><input type="checkbox" class="note-cb"${checked ? " checked" : ""}${!view || o.locked ? " disabled" : ""}><span class="note-ct">${body}</span></label></li>`;
    else if (kind === "li") html += `<li class="note-li${cls}"${dl}>${body || "<br>"}</li>`;
    else if (kind === "num") html += `<li class="note-num${cls}"${dl}${ex ? ` style="list-style:none"` : ""}>${body}</li>`;
    else if (kind === "q") html += `<blockquote class="note-q"${dl}>${body || "<br>"}</blockquote>`;
    else if (kind === "h") html += `<${tag} class="note-h"${dl}>${body || "<br>"}</${tag}>`;
    else html += `<p class="note-p"${dl}>${body || "<br>"}</p>`;
    if (eol >= s.length) break;
    pos = eol + 1; line++;
  }
  if (list) html += "</ul>";
  return { html, blocks, reds };
}

// The note as an HTML string, one block per source line with data-line (history previews and PDF export use it).
// opts: {forExport, blackout (export only, default true), formatted (default: the setting)}. Without forExport, redactions are
// non-interactive hidden bars (their text is never in the output) and checkboxes are disabled; with it, links are plain text
// followed by their URL and each redaction is a fixed "██████" (or its text when blackout is false).
function renderNoteHTML(text, opts = {}) {
  return noteRender(text, { mode: opts.forExport ? "export" : "preview", blackout: opts.blackout, formatted: opts.formatted }).html;
}

/* ---------- view mode ---------- */
const noteViews = new WeakMap(); // ctx → view state (Show source needs it)
const NOTE_REVEAL_MS = 30000;

// View mode: render the note into #noteview and return the find target for wireFind (see noteTarget).
function wireNoteView(ctx) {
  const el = ctx.q("#noteview"), bw = ctx.q(".bodywrap"); if (!el || !bw) return null;
  bw.classList.add("hidden"); el.classList.remove("hidden");
  const ta = ctx.q("#body"); if (ta) { ta.textContent = ""; ta.value = ""; } // the raw note (with its hidden text) stays out of the DOM until Show source
  el.tabIndex = -1; el.setAttribute("role", "region"); el.setAttribute("aria-label", "Notes");
  const v = { ctx, el, ta: ctx.q("#body"), blocks: [], reds: [], starts: new Int32Array(0), text: "", els: [], btns: [], open: new Map(), seg: new Map(), hits: new Set(), byFind: new Set(), skip: -1, source: false, target: null };
  noteViews.set(ctx, v);
  noteDraw(v);
  el.addEventListener("click", e => {
    const link = e.target.closest(".note-link"); if (link) { openExternal(link.dataset.href); return; }
    const btn = e.target.closest(".note-redact"); if (btn) { const gi = v.btns.indexOf(btn); if (gi >= 0) noteToggle(v, gi); }
  });
  el.addEventListener("change", e => { if (e.target.matches(".note-cb")) noteCheck(v, e.target); });
  const blur = () => { if (!v.open.size) return; for (const gi of [...v.open.keys()]) { if (v.byFind.has(gi)) v.skip = gi; noteConceal(v, gi); } v.target?.repaint?.(); };
  addEventListener("blur", blur);
  ctx.onClose(() => { removeEventListener("blur", blur); for (const gi of [...v.open.keys()]) noteConceal(v, gi); el.textContent = ""; v.blocks = []; v.reds = []; v.text = ""; v.seg.clear(); });
  return (v.target = noteTarget(v));
}
function noteDraw(v) {
  const body = editing?.body ?? "";
  v.seg.clear(); v.open.clear(); v.byFind.clear(); v.hits.clear();
  if (!body.trim()) { v.el.innerHTML = `<p class="note-none">No notes.</p>`; v.blocks = []; v.reds = []; v.els = []; v.btns = []; v.text = ""; v.starts = new Int32Array(0); return; }
  const r = noteRender(body, { mode: "view", locked: !!data?.drafts?.[v.ctx.cardId] });
  v.el.innerHTML = r.html; v.blocks = r.blocks; v.reds = r.reds;
  v.els = [...v.el.querySelectorAll("[data-line]")]; v.btns = [...v.el.querySelectorAll(".note-redact")];
  v.starts = new Int32Array(v.blocks.length); let at = 0;
  v.blocks.forEach((b, i) => { v.starts[i] = at; at += b.text.length + 1; });
  v.text = v.blocks.map(b => b.text).join("\n");
}
// Reveal / hide one redaction: its text is in the DOM (a sibling span) only while revealed.
function noteReveal(v, gi, byFind) {
  if (v.open.has(gi)) { if (!byFind && v.byFind.delete(gi)) noteRevealTimer(v, gi); return false; }
  const btn = v.btns[gi]; if (!btn) return false;
  const span = document.createElement("span"); span.className = "note-reveal"; span.textContent = v.reds[gi];
  btn.after(span); btn.setAttribute("aria-expanded", "true"); btn.setAttribute("aria-label", "Hide"); btn.innerHTML = ico("eyeOff"); btn.classList.remove("note-hit");
  v.open.set(gi, { span, timer: 0 }); v.seg.clear();
  if (byFind) v.byFind.add(gi); else noteRevealTimer(v, gi);
  return true;
}
function noteRevealTimer(v, gi) { const o = v.open.get(gi); clearTimeout(o.timer); o.timer = setTimeout(() => { if (noteConceal(v, gi)) v.target?.repaint?.(); }, NOTE_REVEAL_MS); }
function noteConceal(v, gi) {
  const o = v.open.get(gi); if (!o) return false;
  clearTimeout(o.timer); o.span.remove(); v.open.delete(gi); v.byFind.delete(gi); v.seg.clear();
  const btn = v.btns[gi], n = [...(v.reds[gi] || "")].length;
  if (btn) { btn.textContent = ""; btn.setAttribute("aria-expanded", "false"); btn.setAttribute("aria-label", `Hidden text, ${n} character${n === 1 ? "" : "s"}. Show`); }
  return true;
}
function noteToggle(v, gi) {
  if (v.open.has(gi)) { if (v.byFind.has(gi)) v.skip = gi; noteConceal(v, gi); } // hiding the current find match keeps it hidden until the match changes
  else { if (v.skip === gi) v.skip = -1; noteReveal(v, gi, false); }
  v.target?.repaint?.();
}
// Checklist toggle: patch only that line of the stored card and the working copy, save (no history version), revert on failure.
async function noteCheck(v, cb) {
  const ctx = v.ctx, li = cb.closest("[data-line]"), line = +li.dataset.line, want = cb.checked;
  const undo = () => { cb.checked = !want; li.classList.toggle("note-done", !want); };
  if (data?.drafts?.[ctx.cardId]) { undo(); cb.disabled = true; toast("This card has an unsaved draft. Restore or discard it first.", "error"); return; }
  const card = data?.boards.flatMap(b => b.cards).find(c => c.id === ctx.cardId);
  const p = card ? noteCheckPos(card.body, line) : -1;
  if (p < 0) { undo(); toast("Could not update the checklist.", "error"); return; }
  const before = card.body, beforeAt = card.updated, after = before.slice(0, p) + (want ? "x" : " ") + before.slice(p + 1), now = Date.now();
  card.body = after; card.updated = now;
  if (!ctx.isClosed() && editing?.id === card.id) { editing.body = after; editing.updated = now; }
  li.classList.toggle("note-done", want); cb.disabled = true;
  const e = epoch, r = await save({ quiet: true });
  if (!live(e)) return;
  if (!ctx.isClosed()) cb.disabled = !!data.drafts?.[ctx.cardId];
  if (r?.ok) { if (!ctx.isClosed()) ctx.changed(); renderCards(false); return; }
  if (card.body === after) { card.body = before; card.updated = beforeAt; }
  if (!ctx.isClosed() && editing?.id === card.id && editing.body === after) { editing.body = before; editing.updated = beforeAt; }
  if (!ctx.isClosed()) undo();
  toast("Could not save the checklist change.", "error");
}
function noteCheckPos(body, line) { // raw offset of the " " / "x" inside "- [ ] " on that line, or -1
  let at = 0; for (let k = 0; k < line; k++) { at = body.indexOf("\n", at); if (at < 0) return -1; at++; }
  const m = /^(\s*)[-*] \[([ xX])\] /.exec(body.slice(at, at + 80)); return m ? at + m[1].length + 3 : -1;
}

/* The view-mode find target (wireFind's `view`). Regions are the line blocks; offsets are global in `text` (the blocks'
   searchable texts joined by "\n"). Ranges are built lazily over each block's DOM text nodes; a match inside a hidden redaction
   gets a range around its bar (which has no text, so nothing is painted: the bar is outlined instead). */
function noteTarget(v) {
  const blockOf = g => { let lo = 0, hi = v.starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (v.starts[m] <= g) lo = m; else hi = m - 1; } return lo; };
  const segs = b => { // [{o, n, node, no}] for visible text, [{o, n, d, x}] for redactions
    let s = v.seg.get(b); if (s) return s;
    s = [];
    const walk = document.createTreeWalker(v.els[b], NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement?.closest(".note-reveal") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    let node = walk.nextNode(), no = 0;
    for (const c of v.blocks[b].chunks) {
      if (c.d >= 0) { s.push({ o: c.o, n: c.n, d: c.d, x: c.x }); continue; }
      let left = c.n, o = c.o;
      while (left > 0 && node) {
        const take = Math.min(left, node.data.length - no);
        if (take > 0) { s.push({ o, n: take, node, no }); o += take; left -= take; no += take; }
        if (no >= node.data.length) { node = walk.nextNode(); no = 0; }
      }
    }
    v.seg.set(b, s); return s;
  };
  const point = (b, off, end) => { // → [container, offset]
    const s = segs(b), el = v.els[b];
    if (!s.length) return [el, end ? el.childNodes.length : 0];
    let lo = 0, hi = s.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1, p = s[m]; if (end ? p.o + p.n < off : p.o + p.n <= off) lo = m + 1; else hi = m; }
    const p = s[lo], k = Math.max(0, Math.min(p.n, off - p.o));
    if (p.node) return [p.node, p.no + k];
    const open = v.open.get(p.d);
    if (open?.span.firstChild) return [open.span.firstChild, p.x + k];
    const btn = v.btns[p.d], par = btn.parentNode, idx = Array.prototype.indexOf.call(par.childNodes, btn);
    return [par, end ? idx + 1 : idx];
  };
  const redsIn = (s, e) => { // redaction indices a global [s, e) overlaps
    const out = [];
    for (let b = blockOf(s); b < v.blocks.length && v.starts[b] < e; b++) for (const c of v.blocks[b].chunks) if (c.d >= 0 && v.starts[b] + c.o < e && v.starts[b] + c.o + c.n > s && !out.includes(c.d)) out.push(c.d);
    return out;
  };
  return {
    get text() { return v.text; },
    get source() { return v.source; },
    get body() { return editing?.body ?? ""; }, // the raw note
    range(s, e, liveRange) {
      if (!v.els.length) return null;
      const b1 = blockOf(s), b2 = blockOf(Math.max(s, e - 1));
      const [sc, so] = point(b1, s - v.starts[b1], false), [ec, eo] = point(b2, e - v.starts[b2], true);
      if (!liveRange) return new StaticRange({ startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo });
      const r = document.createRange(); r.setStart(sc, so); r.setEnd(ec, eo); return r;
    },
    raw(g) { // raw note offset of the character at global offset g
      if (!v.blocks.length) return 0;
      const b = blockOf(g), off = g - v.starts[b], ch = v.blocks[b].chunks;
      for (const c of ch) if (off >= c.o && off < c.o + c.n) return c.r + (off - c.o);
      const last = ch.at(-1); return last ? last.r + last.n : 0;
    },
    current(s, e) { // reveal the redactions the current match is in, while it is current; true when the DOM changed
      const inside = s == null ? [] : redsIn(s, e);
      if (!inside.includes(v.skip)) v.skip = -1;
      const want = inside.filter(gi => gi !== v.skip);
      let changed = false;
      for (const gi of [...v.byFind]) if (!want.includes(gi)) changed = noteConceal(v, gi) || changed;
      for (const gi of want) if (!v.open.has(gi)) changed = noteReveal(v, gi, true) || changed;
      return changed;
    },
    outline(list) { // outline the bars of hidden redactions that contain other matches
      const next = new Set(); for (const [s, e] of list) for (const gi of redsIn(s, e)) if (!v.open.has(gi)) next.add(gi);
      for (const gi of v.hits) if (!next.has(gi)) v.btns[gi]?.classList.remove("note-hit");
      for (const gi of next) v.btns[gi]?.classList.add("note-hit");
      v.hits = next;
    },
    anchor() { // first visible line block and its offset from the top of the panel body
      if (!v.els.length) return null;
      const top = v.ctx.q("#pbody").getBoundingClientRect().top;
      let lo = 0, hi = v.els.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (v.els[m].getBoundingClientRect().bottom <= top) lo = m + 1; else hi = m; }
      return { line: v.blocks[lo].line, y: v.els[lo].getBoundingClientRect().top - top };
    },
    focus() { (v.source ? v.ta : v.el).focus({ preventScroll: true }); },
    repaint: null, onswitch: null // set by wireFind
  };
}

// More menu → Show source (view mode): the raw note, read-only, until the panel closes (or "Show formatted").
function showSource(ctx) {
  const v = noteViews.get(ctx); if (!v || v.source || ctx.isClosed()) return;
  const bw = ctx.q(".bodywrap"), tools = ctx.q("#tools");
  for (const gi of [...v.open.keys()]) noteConceal(v, gi);
  v.source = true; v.ta.value = editing.body;
  v.el.classList.add("hidden"); bw.classList.remove("hidden"); ctx.grow();
  tools.innerHTML = `<div class="note-srcbar">${ico("note")}<span>Showing the note’s source (read-only).</span><button type="button" class="note-srcback">Show formatted</button></div>`;
  tools.querySelector(".note-srcback").onclick = () => {
    if (ctx.isClosed()) return;
    v.source = false; tools.textContent = ""; bw.classList.add("hidden"); v.el.classList.remove("hidden"); v.ta.value = "";
    v.target?.onswitch?.(); v.el.focus({ preventScroll: true });
  };
  v.target?.onswitch?.();
  v.ta.focus({ preventScroll: true });
}

/* ---------- edit mode: toolbar + Ctrl+Shift+R ---------- */
const NOTE_TOOLS = [
  ["bold", "noteBold", "Bold"], ["italic", "noteItalic", "Italic"], ["strike", "noteStrike", "Strikethrough"], ["code", "noteCode", "Code"], "-",
  ["heading", "noteHeading", "Heading"], ["list", "noteList", "Bulleted list"], ["check", "checkSquare", "Checklist"], ["link", "noteChain", "Link"], "-",
  ["redact", "redact", "Redact"]
];
// Edit mode: the formatting toolbar in #tools (incl. Redact) and Ctrl+Shift+R on the panel.
function wireNoteTools(ctx) {
  const ta = ctx.q("#body"), tools = ctx.q("#tools"), panel = ctx.q(".panel"); if (!ta || !tools) return;
  tools.innerHTML = `<div class="note-tools" role="toolbar" aria-label="Formatting" aria-controls="body">${NOTE_TOOLS.map((t, i) => t === "-" ? `<span class="note-sep" aria-hidden="true"></span>`
    : `<button type="button" class="note-tool${t[0] === "redact" ? " note-tool-redact" : ""}" data-tool="${t[0]}" tabindex="${i ? -1 : 0}" title="${esc(t[0] === "redact" ? `Hide the selected text (${MOD}+Shift+R)` : t[2])}" aria-label="${esc(t[2])}">${ico(t[1])}${t[0] === "redact" ? "<span>Redact</span>" : ""}</button>`).join("")}</div>`;
  const btns = [...tools.querySelectorAll(".note-tool")];
  tools.addEventListener("mousedown", e => { if (e.target.closest(".note-tool")) e.preventDefault(); }); // keep the note's focus and selection
  tools.addEventListener("click", e => { const b = e.target.closest(".note-tool"); if (b && !ctx.isClosed()) noteApply(ta, b.dataset.tool); });
  tools.addEventListener("keydown", e => {
    const i = btns.indexOf(document.activeElement); if (i < 0) return;
    const go = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: btns.length - 1 }[e.key];
    if (go == null) return; e.preventDefault();
    const n = btns[(go + btns.length) % btns.length]; btns.forEach(b => { b.tabIndex = b === n ? 0 : -1; }); n.focus();
  });
  panel?.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== "r") return;
    e.preventDefault(); if (e.isComposing || e.keyCode === 229) return;
    if (document.activeElement === ta || tools.contains(document.activeElement)) { e.stopPropagation(); noteApply(ta, "redact"); }
  });
}
// Replace [s, e) through the undo stack (execCommand also fires the textarea's input event, so everything updates), then select.
function noteEdit(ta, s, e, text, selS = s, selE = s + text.length) {
  ta.focus({ preventScroll: true }); ta.setSelectionRange(s, e);
  const ok = text ? document.execCommand("insertText", false, text) : document.execCommand("delete");
  if (!ok) { ta.setRangeText(text, s, e, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); }
  ta.setSelectionRange(selS, selE);
}
const noteTrim = (v, s, e) => { while (s < e && /\s/.test(v[s])) s++; while (e > s && /\s/.test(v[e - 1])) e--; return [s, e]; };
const noteWord = (v, p) => { let s = p, e = p; while (s > 0 && !/\s/.test(v[s - 1])) s--; while (e < v.length && !/\s/.test(v[e])) e++; return [s, e]; };
const noteRedEscape = t => t.replace(/\\(?=[|\\]|$)|\|/g, c => "\\" + c); // text → inner of ||inner|| that shows exactly that text
function noteApply(ta, tool) {
  ta.focus({ preventScroll: true });
  const v = ta.value; let s = ta.selectionStart, e = ta.selectionEnd;
  if (tool === "redact") {
    const hit = redactRanges(v).filter(r => (s === e ? s >= r[0] && s <= r[1] : r[0] < e && r[1] > s));
    if (hit.length) { // unwrap: the redactions the selection touches become plain text again
      const a = Math.min(s, hit[0][0]), b = Math.max(e, hit.at(-1)[1]);
      let out = "", at = a; for (const [x, y, ix, iy] of hit) { out += v.slice(at, x) + noteUnescape(v.slice(ix, iy)); at = y; } out += v.slice(at, b);
      if (hit.length === 1 && s >= hit[0][0] && e <= hit[0][1]) { const inner = noteUnescape(v.slice(hit[0][2], hit[0][3])); return noteEdit(ta, a, b, out, a, a + inner.length); }
      return noteEdit(ta, a, b, out, a, a + out.length);
    }
    if (s === e) [s, e] = noteWord(v, s);
    [s, e] = noteTrim(v, s, e);
    if (s === e) { toast("Select the text you want to hide first."); return; }
    const sel = v.slice(s, e);
    if (!sel.includes("\n")) { const inner = noteRedEscape(sel); return noteEdit(ta, s, e, "||" + inner + "||", s + 2, s + 2 + inner.length); }
    const out = sel.split("\n").map(l => { const [a, b] = noteTrim(l, 0, l.length); return a === b ? l : l.slice(0, a) + "||" + noteRedEscape(l.slice(a, b)) + "||" + l.slice(b); }).join("\n");
    return noteEdit(ta, s, e, out, s, s + out.length);
  }
  const marks = { bold: "**", italic: "*", strike: "~~", code: "`" };
  if (marks[tool]) {
    const m = marks[tool], n = m.length;
    if (s === e) { const [a, b] = noteWord(v, s); if (a === b) return noteEdit(ta, s, e, m + m, s + n, s + n); s = a; e = b; }
    [s, e] = noteTrim(v, s, e); if (s === e) return;
    const sel = v.slice(s, e);
    if (v.slice(s - n, s) === m && v.slice(e, e + n) === m && (m !== "*" || (v[s - n - 1] !== "*" && v[e + n] !== "*"))) return noteEdit(ta, s - n, e + n, sel, s - n, e - n);
    if (sel.length > 2 * n && sel.startsWith(m) && sel.endsWith(m) && (m !== "*" || (sel[1] !== "*" && sel.at(-2) !== "*"))) return noteEdit(ta, s, e, sel.slice(n, -n), s, e - 2 * n);
    if (!sel.includes("\n")) return noteEdit(ta, s, e, m + sel + m, s + n, e + n);
    const out = sel.split("\n").map(l => { const [a, b] = noteTrim(l, 0, l.length); return a === b ? l : l.slice(0, a) + m + l.slice(a, b) + m + l.slice(b); }).join("\n");
    return noteEdit(ta, s, e, out, s, s + out.length);
  }
  if (tool === "link") {
    const sel = v.slice(s, e).trim();
    if (sel && !sel.includes("\n") && safeUrl(sel)) return noteEdit(ta, s, e, `[link text](${sel})`, s + 1, s + 10);
    const label = sel && !sel.includes("\n") ? sel : "link text", t = `[${label}](https://)`;
    return noteEdit(ta, s, e, t, s + label.length + 3, s + t.length - 1);
  }
  // line prefixes (heading, bulleted list, checklist): toggled on every selected line
  const RE = { heading: /^#{1,3} /, list: /^(\s*)[-*] (?!\[[ xX]\] )/, check: /^(\s*)[-*] \[[ xX]\] / }[tool]; if (!RE) return;
  const ls = v.lastIndexOf("\n", s - 1) + 1; let le = v.indexOf("\n", e > s && v[e - 1] === "\n" ? e - 1 : e); if (le < 0) le = v.length;
  const lines = v.slice(ls, le).split("\n"), filled = lines.filter(l => l.trim());
  const on = filled.length > 0 && filled.every(l => RE.test(l));
  const out = lines.map(l => {
    if (!l.trim() && lines.length > 1) return l;
    if (on) return tool === "heading" ? l.replace(RE, "") : l.replace(RE, "$1");
    if (RE.test(l)) return l;
    if (tool === "heading") return "# " + l;
    const m = /^(\s*)(?:[-*] (?:\[[ xX]\] )?)?/.exec(l);
    return m[1] + (tool === "list" ? "- " : "- [ ] ") + l.slice(m[0].length);
  }).join("\n");
  if (out === v.slice(ls, le)) return;
  if (lines.length === 1) { const c = Math.max(ls, Math.min(ls + out.length, e + out.length - (le - ls))); return noteEdit(ta, ls, le, out, s === e ? c : ls, c); }
  return noteEdit(ta, ls, le, out, ls, ls + out.length);
}
