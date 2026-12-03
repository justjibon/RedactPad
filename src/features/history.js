/* RedactPad 2.0 — history (Track C3): card versions (last 10, restore) and encrypted autosave drafts (recovery after a crash or lock). */

// Called when an existing card is saved: if its content changed, put the previous content in next.history (newest first, max 10).
function recordVersion(prev, next) { }
// Remove the draft for this key from data.drafts. Returns true if one was removed (the caller saves).
function clearDraft(key) { if (!data?.drafts?.[key]) return false; delete data.drafts[key]; return true; }
// Synchronously store the open editor's unsaved content as a draft (lock() saves the vault right after).
function writeDraft(ctx) { }
// Card panel: autosave timer, "Draft saved" chip (#draftchip) and the recovered-draft banner (#notice).
function wireDrafts(ctx) { }
// Card panel → History button.
function showHistory(ctx) { }
// After unlock: "Recovered unsaved changes in N cards" toast with Review.
function recoverDrafts() { }
