/* RedactPad 2.0 — import (Track O2): passwords from CSV (browsers, Bitwarden, KeePass), notes from .txt/.md files,
   and shared cards (.rpshare). Also owns the USB-mode card on the unlock screen (in gate()). */

// Settings → Import.
function showImport() { }
// Unlock screen (F18): "Vaults on this drive" card into el; onPick(path) continues the unlock flow with that file.
function renderPortable(el, onPick) { }
