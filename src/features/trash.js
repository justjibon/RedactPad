/* RedactPad 2.0 — trash and undo (Track O2). Deleting a card or board moves it to data.trash (30 days) with an Undo toast.
   Also owns in renderer.js: deleteCard, removeBoard. */

// Remove trash items older than 30 days (after unlock and hourly while unlocked); saves if anything was removed.
function purgeTrash() { }
// Number of items in the trash (sidebar count).
const trashCount = () => data.trash.length;
// Render the Trash view into the content element (the main area) — called by renderCards when view is {type:"smart", id:"trash"}.
function renderTrashView(content) { content.innerHTML = `<div class="view"><div class="head"><div><div class="eyebrow">SMART LIST</div><h1>Trash</h1></div></div></div>`; }
// Settings → Daily backups → Restore…: list the backups and restore one (after a confirm; password prompt if needsPassword).
function showRestoreBackups() { }
// Ctrl+Z on the main screen (not typing, no dialog open): undo the last delete while its toast is still showing. Returns true if it did.
function undoLastDelete() { return false; }
