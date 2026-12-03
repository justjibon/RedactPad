/* RedactPad 2.0 — fields (Track C1): card templates, secret fields (hidden, reveal, one-click copy), password generator,
   2FA codes (TOTP, opt-in) and the password health check. */

// New card panel: template chips (Note · Login · Bank card · Wi-Fi · ID / passport · License key) into ctx.q("#tpl").
function wireTemplates(ctx) { }
// Card panel: the card's fields into ctx.q("#fields") (view rows with copy / edit inputs with tools).
function wireFields(ctx) { }
// Text for the panel's Copy button: title, non-secret fields ("Label: value") and the note. Never secret values.
const cardCopyText = c => (c.title ? c.title + "\n\n" : "") + c.body;
// Settings → Password health.
function showPasswordHealth() { }
