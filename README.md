<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.png">
    <img src="docs/brand/logo-light.png" alt="RedactPad — Encrypted Notes" width="440">
  </picture>
</p>

<p align="center">
  <b>Offline, password-encrypted notes for Windows.</b><br>
  Boards, color cards and encrypted attachments, kept in one file that never leaves your computer.
</p>

<p align="center">
  <img alt="Version 1.3.0" src="https://img.shields.io/badge/version-1.3.0-6657dc?style=flat-square">
  <img alt="Windows portable" src="https://img.shields.io/badge/Windows-portable-0078d4?style=flat-square&logo=windows&logoColor=white">
  <img alt="AES-256-GCM" src="https://img.shields.io/badge/encryption-AES--256--GCM-2f8a57?style=flat-square">
  <img alt="100% offline" src="https://img.shields.io/badge/network-100%25%20offline-e69f00?style=flat-square">
  <img alt="Electron 35" src="https://img.shields.io/badge/Electron-35-47848f?style=flat-square&logo=electron&logoColor=white">
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#quick-tour">Quick tour</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#how-your-notes-are-protected">Security</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#changelog">Changelog</a>
</p>

<p align="center">
  <img src="docs/screenshots/hero.png" alt="RedactPad main window: the Finance board with color cards" width="920">
</p>

---

## Features

| | |
|---|---|
| 🔐 **One encrypted vault** | Everything is sealed with AES-256-GCM using a key derived from your password with scrypt. The vault is a single `.enc` file that you own, move and back up. |
| 🗂️ **Boards and color cards** | Group notes into boards, give every card a color, pin the important ones, drag to reorder, duplicate or move cards between boards. |
| 🔎 **Search, then find** | Search every board at once, then use **Find in card** to jump between highlighted matches inside a long note. *New in 1.3* |
| 📎 **Encrypted attachments** | Drop files onto a card or paste screenshots. Up to 25 MB per file, stored inside the vault, with an image gallery. |
| 🙈 **Privacy toolkit** | Blur card titles until you hover, blur the window when it loses focus, block screenshots and screen sharing, and clear copied text from the clipboard automatically. |
| ⏱️ **Auto-lock** | Locks after 1–30 minutes of inactivity (with a 30-second countdown) or as soon as you minimize. A card you're still editing is saved before an idle lock. |
| 🌗 **Light, Dark or Auto** | The theme follows Windows or your choice. It's stored inside the vault, so it travels with it. |
| ⌨️ **Keyboard friendly** | Shortcuts for everything you do often. Press <kbd>?</kbd> to see them. |

---

## Quick tour

> The screenshots use made-up demo data.

### 1. Create or unlock your vault

Start RedactPad and choose **Create a new vault** (pick a folder and a strong password; there's a built-in generator) or **I already have an encrypted vault** to open an existing `.enc` file.

<p align="center">
  <img src="docs/screenshots/welcome.png" alt="Welcome screen with the two vault options" width="49%">
  <img src="docs/screenshots/unlock.png" alt="Unlock screen asking for the vault password" width="49%">
</p>

> [!IMPORTANT]
> Your password is never stored or sent anywhere. **It cannot be recovered**, so keep it somewhere safe and export a backup now and then (Settings → Export encrypted backup).

### 2. Organize with boards and color cards

Boards live in the sidebar; each has a color and an optional description. Cards show their title, a pin and an attachment count. **Right-click** a card (or press the menu key) to open, edit, pin, duplicate, move to another board or delete it. With *Manual order* selected, drag cards to rearrange them.

<p align="center">
  <img src="docs/screenshots/card-menu.png" alt="Right-click menu on a card: Open, Edit, Unpin, Duplicate, Move to another board and Delete" width="920">
</p>

### 3. Search all boards

Press <kbd>Ctrl</kbd> <kbd>F</kbd> and type. Results come from every board (card titles, notes and board names). Matching words are highlighted in the card titles, and each result shows which board it belongs to.

<p align="center">
  <img src="docs/screenshots/search.png" alt="Search results across all boards" width="920">
</p>

### 4. Find inside a card <sup>new in 1.3</sup>

Long notes no longer need scrolling. Open a card and use the **Find in card** box in its header (or press <kbd>Ctrl</kbd> <kbd>F</kbd>):

- every match is highlighted, and the counter shows where you are (`2/7`);
- <kbd>Enter</kbd> / <kbd>Shift</kbd> <kbd>Enter</kbd> (or <kbd>F3</kbd> / <kbd>Shift</kbd> <kbd>F3</kbd>) jump to the next or previous match and scroll it into view;
- attachment names are searched too;
- <kbd>Esc</kbd> clears the search, and pressing it again returns you to the note.

Open a card from the main search and its Find box is already filled in, so you land right on the word you searched for. Click **Edit card** and you keep your place, with the cursor at the current match.

<p align="center">
  <img src="docs/screenshots/find-in-card.png" alt="A long travel itinerary with every occurrence of 'hotel' highlighted and the current match in orange" width="920">
</p>

### 5. Attach files

In edit mode, drop files anywhere on the card, paste an image, or click **Add files** (an empty card shows a drop zone). Images get a preview and open full size in a gallery (use the arrow keys); other files can be downloaded again at any time.

The note grows with its text, so the whole card scrolls as one page. Attachments sit in their own section below it, after a divider, with a file count.

<p align="center">
  <img src="docs/screenshots/attachments.png" alt="The end of a note, a divider, then the Attachments section with an image preview and a PDF" width="920">
</p>

### 6. Privacy mode

Click the eye icon in the top bar or press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>H</kbd> to blur card titles and board names. Hover a card to read it. Handy when someone is looking over your shoulder or you're sharing your screen.

<p align="center">
  <img src="docs/screenshots/privacy.png" alt="Privacy mode: card titles blurred except the one under the mouse" width="920">
</p>

### 7. Settings

Everything is stored inside the encrypted vault: theme, auto-lock, lock on minimize, privacy mode, blur on focus loss, screen-capture blocking and clipboard clearing. This is also where you change your password and export an encrypted backup.

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Settings dialog with appearance, security and vault options" width="480">
</p>

### 8. Dark mode

Pick **Dark** in Settings, or **Auto** to follow Windows.

<p align="center">
  <img src="docs/screenshots/dark.png" alt="The Travel board in dark mode" width="49%">
  <img src="docs/screenshots/dark-card.png" alt="A card open in dark mode, with Find in card highlighting 'hotel'" width="49%">
</p>

---

## Keyboard shortcuts

| Action | Shortcut |
|---|---|
| New card | <kbd>Ctrl</kbd> <kbd>N</kbd> |
| Search all boards | <kbd>Ctrl</kbd> <kbd>F</kbd> |
| Find inside an open card | <kbd>Ctrl</kbd> <kbd>F</kbd> (with a card open) |
| Next / previous match in a card | <kbd>Enter</kbd> / <kbd>Shift</kbd> <kbd>Enter</kbd> or <kbd>F3</kbd> / <kbd>Shift</kbd> <kbd>F3</kbd> |
| Save card (in the editor) | <kbd>Ctrl</kbd> <kbd>S</kbd> |
| Lock the vault | <kbd>Ctrl</kbd> <kbd>L</kbd> |
| Settings | <kbd>Ctrl</kbd> <kbd>,</kbd> |
| Toggle privacy mode | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>H</kbd> |
| Close a dialog or panel | <kbd>Esc</kbd> |
| Show all shortcuts | <kbd>?</kbd> |

---

## How your notes are protected

- **Key derivation:** scrypt (N = 65536, r = 8, p = 1) with a random 16-byte salt turns your password into a 256-bit key.
- **Encryption:** AES-256-GCM with a fresh random 12-byte IV on every save. The GCM tag detects tampering or a wrong password.
- **The key stays out of the UI.** The window drops your password as soon as the vault opens; the derived key lives only in Electron's main process and is wiped when you lock.
- **Careful writes:** each save goes to a temporary file first, and a `.bak` copy of the vault as it was when you unlocked it is kept next to it.
- **Hardened Electron:** context isolation, sandboxed renderer, a strict Content-Security-Policy, no navigation or new windows, DevTools disabled in packaged builds, and only one instance at a time (so two windows can't overwrite the same vault).
- **Offline:** no accounts, servers or telemetry. The only link that leaves the app is the developer's website (About dialog and unlock screen).

Older vaults are still supported: vaults from versions before 1.2 open normally and are re-encrypted with the stronger settings on their first save.

---

## Build from source

You need Windows and [Node.js](https://nodejs.org/) LTS.

```bash
npm install
```

```bash
npm start
```

```bash
npm run dist:win
```

`npm start` runs the app in development mode. `npm run dist:win` builds the portable app into `dist/` (`RedactPad-Portable-1.3.0.exe`).

<details>
<summary>Project layout</summary>

```text
src/
  main.js       Electron main process: window, encryption, vault and file access
  preload.js    the small, safe bridge between the window and the main process
  renderer.js   the whole interface (vanilla JavaScript, no framework)
  style.css     light and dark themes
  index.html    page shell with the Content-Security-Policy
assets/         app icon and logo
docs/           README screenshots and logo variants
```

</details>

---

## FAQ

<details>
<summary><b>I forgot my password. Can I get my notes back?</b></summary>

No. There is no back door and nothing is stored online, which is the point of RedactPad. Keep your password in a safe place and export encrypted backups regularly.
</details>

<details>
<summary><b>Where are my notes stored?</b></summary>

In the `.enc` file you chose when you created the vault (plus its `.bak` copy in the same folder). Settings are stored inside the vault too, so copying that one file moves everything.
</details>

<details>
<summary><b>Can I run it from a USB stick?</b></summary>

Yes. The Windows build is a single portable `.exe` that needs no installation. Keep it and your vault on the stick.
</details>

<details>
<summary><b>Does it work on macOS or Linux?</b></summary>

RedactPad is built and packaged for Windows. It's an Electron app, so `npm start` can run it on macOS or Linux for development, but only the Windows portable build is provided.
</details>

<details>
<summary><b>Can older versions open my vault?</b></summary>

1.2 and 1.3 use the same vault format, so they can open each other's vaults. 1.1 can't open a vault saved by 1.2 or later, so export a backup first if you still need a 1.1-compatible copy.
</details>

<details>
<summary><b>How large can attachments be?</b></summary>

Up to 25 MB per file. Attachments are stored inside the vault, so very large files make the vault, and every save, bigger.
</details>

---

## Changelog

### 1.3.0

- **Find in card:** a search box in the card header highlights every match, shows a counter and jumps between matches (<kbd>Enter</kbd>, <kbd>Shift</kbd> <kbd>Enter</kbd>, <kbd>F3</kbd>). <kbd>Ctrl</kbd> <kbd>F</kbd> opens it while a card is open; attachment names are searched too.
- Opening a card from the main search jumps straight to the word you searched for, and switching from viewing to editing keeps your place.
- The note area grows with its text, so a card scrolls as one page instead of the note scrolling inside a small box.
- Attachments have their own section with a clear divider, spacing and a file count, plus a drop zone on empty cards. The "Drop files" overlay now stays visible however far you've scrolled.
- Fixed: search highlighting could garble card titles containing `&`, `<`, `"` or `'`.

### 1.2.0

- **Security:** stronger key derivation (scrypt N = 65536) with automatic upgrade of older vaults; the derived key lives only in the main process; auto-lock with countdown; lock on minimize; privacy mode, blur on focus loss, screen-capture blocking and clipboard auto-clear; change password; encrypted backup export and an automatic `.bak` copy; Content-Security-Policy, blocked navigation and new windows, DevTools disabled in packaged builds, single-instance lock; delete confirmations no longer confirm on <kbd>Enter</kbd>.
- **Notes:** pin, duplicate, move to another board, drag to reorder and sort cards; right-click menu; highlighted search results; drag and drop or paste attachments (25 MB per file) with sizes and an image gallery; unsaved-changes guard, word count, edited time and board colors.
- **Polish:** Light / Dark / Auto theme, animations that respect "reduce motion", toasts, password strength meter, show/hide and generator, keyboard shortcuts, and an About dialog.

---

<p align="center">
  <img src="assets/redactpad-icon.png" alt="" width="56"><br>
  Developed by <b>Nazrul Islam Jibon</b> · <a href="https://justjibon.com">justjibon.com</a><br>
  <sub>© 2026 Nazrul Islam Jibon. All rights reserved.</sub>
</p>
