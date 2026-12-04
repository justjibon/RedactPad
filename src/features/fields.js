/* RedactPad 2.0 — fields (Track C1): card templates, secret fields (hidden, reveal, one-click copy), password generator,
   2FA codes (TOTP, opt-in) and the password health check. */

// New card panel: template chips (Note · Login · Bank card · Wi-Fi · ID / passport · License key) into ctx.q("#tpl").
function wireTemplates(ctx) { }
// Card panel: the card's fields into ctx.q("#fields") — edit inputs with tools, or (view mode) renderFieldsView.
function wireFields(ctx) { }
// Read-only field rows for a card into el (view mode, and history previews with {preview: true}: masked, no live TOTP).
function renderFieldsView(el, card, { preview = false } = {}) { }
// Text for the panel's Copy button: title, non-secret fields ("Label: value") and the note with redactions replaced. Never secret values.
function cardCopyText(card) { return (card.title ? card.title + "\n\n" : "") + stripRedactions(card.body, "[redacted]"); }
// Settings → Password health.
function showPasswordHealth() { }
