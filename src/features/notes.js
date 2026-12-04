/* RedactPad 2.0 — notes (Track C2): formatted view (headings, bold, lists, clickable links, tickable checklists),
   inline redaction (||hidden text||, Ctrl+Shift+R) and the in-card find (core wireFind). */

// View mode: render the note into ctx.q("#noteview") and return a find target for wireFind, or null to keep the read-only
// textarea (the fallback until notes.js lands).
function wireNoteView(ctx) { return null; }
// Edit mode: the formatting toolbar in ctx.q("#tools") (incl. Redact, Ctrl+Shift+R).
function wireNoteTools(ctx) { }
// The note as an HTML string, one block per source line with data-line (also used for history previews and PDF export).
// opts: {forExport, blackout}. Fallback: escaped lines, redactions shown as [redacted].
function renderNoteHTML(text, opts = {}) {
  return String(text ?? "").split("\n").map((l, i) => `<p data-line="${i}">${esc(stripRedactions(l, opts.blackout ? "██████" : "[redacted]")) || "<br>"}</p>`).join("");
}
// More menu → Show source (view mode): the raw note, read-only, until the panel closes.
function showSource(ctx) { }
