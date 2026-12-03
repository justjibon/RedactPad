# RedactPad Portable v1.2

Offline, password-encrypted notes for Windows. Boards, colour cards, encrypted attachments, and now a much stronger privacy toolkit.

Developed by **Nazrul Islam Jibon** — https://justjibon.com

## Build
Requires Windows and Node.js LTS. Run `npm install`, then `npm run dist:win`. The build lands in `dist`.
(`npm start` runs it in development.)

## What's new in 1.2
**Security**
- Stronger key derivation (scrypt N=65536). Old vaults open normally and are upgraded automatically on their first save.
- The password is no longer kept in the UI; the derived key lives only in the main process and is wiped on lock.
- Auto-lock after inactivity (Off/1/5/15/30 min) with a 30-second countdown; lock on minimize; unsaved card text is saved before an idle lock.
- Privacy mode (blur card titles until hover), blur-on-focus-loss, optional screen-capture blocking, clipboard auto-clear after copying a card.
- Change password, export encrypted backup, and an automatic `.bak` copy of the vault as it was at the start of each session.
- Content-Security-Policy, blocked navigation/new windows, DevTools disabled in packaged builds, single-instance lock.
- Delete confirmations no longer confirm on Enter.

**Notes**
- Pin cards, duplicate, move to another board, drag to reorder, sort (manual / recent / oldest / A–Z).
- Right-click (or menu key) on a card for actions; search highlights matches.
- Drag & drop files or paste images straight into a card; 25 MB per-file limit; file sizes shown; image gallery with arrow keys.
- Unsaved-changes guard, word count, "edited" time, board colours.

**About**
- New About dialog (click the logo, or Settings → About) with version, developer and website. Credit and link also on the unlock screen.

**Polish**
- Light / Dark / Auto theme (stored inside the vault), animated unlock, staggered card entrance, slide-in editor, toasts, shake on wrong password, password strength meter, show/hide and a password generator.
- Keyboard shortcuts (press `?`): Ctrl+N new card, Ctrl+F search, Ctrl+S save, Ctrl+L lock, Ctrl+, settings, Ctrl+Shift+H privacy.
- Respects "reduce motion".

## Notes
- AES-256-GCM encryption. Keep a backup and remember the password; it cannot be recovered.
- Vaults saved by 1.2 use format v2 and can't be opened by 1.1 — export a backup first if you want to keep a 1.1-compatible copy.
