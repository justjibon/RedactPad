/* RedactPad 2.0 — notes (Track C2): formatted view (headings, bold, lists, clickable links, tickable checklists)
   and inline redaction (||hidden text||, Ctrl+Shift+R). */

// View mode: render the formatted note into ctx.q("#noteview") (hiding the textarea) when Settings → Formatted notes is on.
// Returns a find target for wireFind, or null to keep finding in the plain textarea.
function wireNoteView(ctx) { return null; }
// Edit mode: Ctrl+Shift+R wraps / unwraps the selection in ||…||.
function wireRedact(ctx) { }
// The formatted note as an HTML string (also used for PDF export). blackout: replace redacted characters with █.
function renderNoteHTML(text, { blackout = false } = {}) { return String(text ?? "").split("\n").map(l => `<p>${esc(l) || "<br>"}</p>`).join(""); }
