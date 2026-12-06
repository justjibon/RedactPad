<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.png">
    <img src="docs/brand/logo-light.png" alt="RedactPad — Encrypted Notes" width="440">
  </picture>
</p>

<p align="center">
  <b>Offline, password-encrypted notes for Windows.</b><br>
  Boards, color cards, passwords, 2FA codes and encrypted attachments, kept in a vault that never leaves your computer.
</p>

<p align="center">
  <img alt="Version 2.1.0" src="https://img.shields.io/badge/version-2.1.0-6657dc?style=flat-square">
  <img alt="Windows portable" src="https://img.shields.io/badge/Windows-portable-0078d4?style=flat-square&logo=windows&logoColor=white">
  <img alt="AES-256-GCM" src="https://img.shields.io/badge/encryption-AES--256--GCM-2f8a57?style=flat-square">
  <img alt="100% offline" src="https://img.shields.io/badge/network-100%25%20offline-e69f00?style=flat-square">
  <img alt="Electron 35" src="https://img.shields.io/badge/Electron-35-47848f?style=flat-square&logo=electron&logoColor=white">
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#quick-tour">Quick tour</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#how-your-notes-are-protected">Security</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="#upgrading-from-1x">Upgrading</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#changelog">Changelog</a>
</p>

<p align="center">
  <img src="docs/screenshots/hero.png" alt="RedactPad main window: the Finance board with color cards, due-date badges and smart lists in the sidebar" width="920">
</p>

---

## Download

No terminal and no installer. RedactPad is a single portable app for **Windows**.

<p align="center">
  <a href="https://github.com/justjibon/RedactPad/releases/latest/download/RedactPad-Portable-2.1.0.exe"><img src="https://img.shields.io/badge/Download-RedactPad%202.1.0%20for%20Windows-6657dc?style=for-the-badge&logo=windows&logoColor=white" alt="Download RedactPad 2.1.0 for Windows"></a>
</p>

Click the button, then double-click the file you downloaded. That's it. (Older versions and release notes are on the [Releases page](https://github.com/justjibon/RedactPad/releases).)

**If Windows says "Windows protected your PC":** the app isn't code-signed yet, so SmartScreen warns about any new unsigned program. Click **More info**, then **Run anyway**. The source code is in this repository, so you can read it or build it yourself.

**Your vault:** the first time you open the app, choose **Create a new vault** and pick a folder. Keep the `.enc` file and its `files` folder together, and copy both when you back up. If you forget the password, it can't be recovered.

Developers who want to run or build from source: see [Build from source](#build-from-source).

## Features

Your vault is **a file plus a folder with the same name**: `MyVault.enc` holds your notes and settings, and the `MyVault files` folder next to it holds your encrypted attachments and daily backups. Everything is encrypted with your password and stays on your computer.

| | |
|---|---|
| 🔐 **One encrypted vault** | Everything is sealed with AES-256-GCM using a key derived from your password with scrypt. Attachments live in the vault's folder, each encrypted with its own key. |
| 🗂️ **Boards and color cards** | Group notes into boards, give every card a color, pin, duplicate, drag to reorder or move cards between boards. Give a board an emoji and drag boards into the order you like. *Board emoji and reorder new in 2.0* |
| 🧱 **Board titles** | Split a board into titled groups, such as Facebook and Instagram, each with its own cards. Rename the default "No title" group too. *New in 2.1* |
| 🔁 **Sections in a card** | Keep several logins or bank cards on one card: add a titled section (Account 1, Account 2…) and give each its own fields. *New in 2.1* |
| 🧩 **Templates and secret fields** | Start a card as a Login, Bank card, Wi-Fi, ID / passport or License key. Passwords, PINs and card numbers stay masked until you click Show, with a password generator and strength meter. *New in 2.0* |
| 🔢 **2FA codes** | Save a 2FA secret and the card shows the current one-time code with a countdown ring. Off by default (Settings → General). *New in 2.0* |
| 📝 **Formatted notes and redaction** | Headings, bold, lists, checklists you can tick, quotes, code and links. Wrap sensitive words in `\|\|…\|\|` (<kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>R</kbd>) to hide them until clicked. *New in 2.0* |
| 📅 **Smart lists and due dates** | Smart lists collect Pinned, Recently edited, With attachments, Due soon and Trash. Due dates show badges and a reminder when you unlock. *New in 2.0* |
| ⚡ **Jump anywhere** | <kbd>Ctrl</kbd> <kbd>K</kbd> jumps to any card, board or smart list. <kbd>Ctrl</kbd> <kbd>F</kbd> searches every board, then finds inside a card. *Quick switcher new in 2.0* |
| 📎 **Encrypted attachments** | Drop files onto a card or paste screenshots. Up to 25 MB per file, with an image gallery. Stored in their own encrypted files, so saves stay fast. *New store in 2.0* |
| 🗑️ **Trash, undo and history** | Deleted cards and boards stay in Trash for 30 days, with Undo (<kbd>Ctrl</kbd> <kbd>Z</kbd>). Each card keeps its last 10 versions, and unsaved edits are kept as encrypted drafts. *New in 2.0* |
| 💾 **Daily backups** | The last 7 days you used RedactPad are kept in the vault's folder, ready to restore from Settings. *New in 2.0* |
| 🩺 **Password health** | Finds weak, reused and old passwords, checked on your computer. *New in 2.0* |
| 📥 **Import, export and share** | Import passwords from browser and password-manager CSV files, or notes from text files. Export a card as Markdown or PDF, or share it as a password-protected `.rpshare` file. *New in 2.0* |
| 🙈 **Privacy and locking** | Privacy mode, blur on focus loss, screen-capture blocking and clipboard clearing. Auto-lock, lock on minimize, lock when Windows locks or the PC sleeps, and a panic hotkey. *Sleep lock and panic hotkey new in 2.0* |
| 🔌 **USB friendly** | A single portable `.exe`. Run it from a USB stick and the welcome screen lists the vaults next to it. *New in 2.0* |
| 🌗 **Light, Dark or Auto** | The theme follows Windows or your choice. It's stored inside the vault, so it travels with it. |
| ⌨️ **Keyboard friendly** | Shortcuts for everything you do often. Press <kbd>?</kbd> to see them. |

---

## Quick tour

> The screenshots use made-up demo data.

### 1. Create or unlock your vault

Start RedactPad and choose **Create a new vault** (pick a folder and a strong password; there's a built-in generator) or **I already have an encrypted vault** to open an existing `.enc` file. When you run RedactPad from a USB stick, **Vaults on this drive** lists the vaults next to the app, so you can unlock one with a click.

<p align="center">
  <img src="docs/screenshots/welcome.png" alt="Welcome screen with the two vault options and a 'Vaults on this drive' card" width="49%">
  <img src="docs/screenshots/unlock.png" alt="Unlock screen asking for the vault password" width="49%">
</p>

> [!IMPORTANT]
> Your password is never stored or sent anywhere. **It cannot be recovered**, so keep it somewhere safe and export a backup now and then (Settings → Vault → Export encrypted backup).

### 2. Organize with boards and color cards

Boards live in the sidebar; each has a color or an emoji and an optional description. Drag boards to reorder them, or use **Move up** / **Move down** in a board's menu. Cards show their title (centered), a pin, an attachment count and a due-date badge.

**Right-click** a card (or press the menu key) to open, edit, pin, duplicate, export, share, move to another board or delete it. With *Manual order* selected, drag cards to rearrange them.

<p align="center">
  <img src="docs/screenshots/card-menu.png" alt="Right-click menu on a card: Open, Edit, Unpin, Duplicate, Export as Markdown, Export as PDF, Share securely, Move to another board and Delete" width="920">
</p>

### 3. Templates and secret fields <sup>new in 2.0</sup>

A new card can be a plain **Note** or start from a template: **Login**, **Bank card**, **Wi-Fi**, **ID / passport** or **License key**. Templates add ready-made fields, and you can add your own: Text, Secret, Password, Website, Email, Date, Number or 2FA secret.

- **Secret** and **Password** fields show `••••••••` until you click Show, and hide again after 30 seconds. Copying one clears the clipboard after 30 seconds at most.
- Password fields have a generator and a strength meter.
- **2FA secret** fields take a base32 secret or an `otpauth://` link. Turn on **2FA codes** in Settings → General and the card shows the current code with a countdown ring.
- A bank card's expiry or a passport's expiry date fills in the card's due date if you haven't set one.

<p align="center">
  <img src="docs/screenshots/templates.png" alt="A new card using the Login template: username, a generated strong password, website and 2FA secret" width="49%">
  <img src="docs/screenshots/secret-fields.png" alt="A Login card in view mode: masked password and a live 2FA code with a countdown ring" width="49%">
</p>

### Board titles and sections <sup>new in 2.1</sup>

- **Board titles:** click **Add title** on a board to make groups such as *Facebook* or *Instagram*. Each title has its own **+** (new card in this title), rename, move up / down and remove buttons. Removing a title keeps its cards. Cards without a title sit under **No title**, which you can rename. Move a card with its right-click menu, or drag it onto a card under another title.
- **Sections in a card:** at the bottom of a card, **Add section** adds a titled group (a blank one, or pre-filled as Login, Bank card, Wi-Fi, ID or License key). Use it for a second account at the same bank: *Account 1*, *Account 2*, each with its own fields. Fields move only within their own section.
- **Custom colors:** the rainbow swatch next to the card colors opens a color picker.

### 4. Formatted notes and redaction <sup>new in 2.0</sup>

Write in plain text and RedactPad shows it formatted when you view the card: `#` headings, `**bold**`, `*italic*`, `~~strikethrough~~`, `` `code` ``, `-` lists, `>` quotes, `---` rules, links, and **checklists** (`- [ ]` and `- [x]`) you can tick without opening the editor. The editor's toolbar adds the markup for you. To see the plain text, choose **Show source** in the card's ⋯ menu.

To hide something even on screen, select it and press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>R</kbd> (or click **Redact**). The text is wrapped in `||…||` and shows as a bar. Click the bar to reveal it; it hides again after 30 seconds. Links ask before they open in your browser.

<p align="center">
  <img src="docs/screenshots/formatted-note.png" alt="A travel itinerary with headings, a link, a checklist with two ticked items, and redacted booking numbers shown as bars" width="920">
</p>

### 5. Smart lists and due dates <sup>new in 2.0</sup>

**Smart lists** collect cards from every board: **Pinned**, **Recently edited** (last 7 days), **With attachments**, **Due soon** and **Trash**.

Add a **due date** from **Add field → Due date** for renewals, expiry dates and bills. Cards show *Due in 3 days*, *Due today* or *Overdue*, and when you unlock, a reminder tells you how many cards are due soon (at most once a day). Choose how far ahead counts as "soon" in Settings → General (7 to 60 days).

<p align="center">
  <img src="docs/screenshots/smart-lists.png" alt="The Due soon smart list with an overdue card and three cards due within 12 days; the sidebar shows smart lists" width="920">
</p>

### 6. Jump anywhere with Ctrl+K <sup>new in 2.0</sup>

Press <kbd>Ctrl</kbd> <kbd>K</kbd> and type a few letters to jump to a card, board or smart list. With nothing typed, it shows your recent cards.

<p align="center">
  <img src="docs/screenshots/quick-switcher.png" alt="The quick switcher: typing 'tr' lists the Trash smart list, the Travel board and matching cards" width="920">
</p>

### 7. Search all boards

Press <kbd>Ctrl</kbd> <kbd>F</kbd> and type. Results come from every board: card titles, notes, field values (never secret ones) and board names. Matching words are highlighted in the card titles, and each result shows which board it belongs to.

<p align="center">
  <img src="docs/screenshots/search.png" alt="Search results across all boards" width="920">
</p>

### 8. Find inside a card

Open a card and use the **Find in card** box in its header (or press <kbd>Ctrl</kbd> <kbd>F</kbd>):

- every match is highlighted, and the counter shows where you are (`4/7`);
- <kbd>Enter</kbd> / <kbd>Shift</kbd> <kbd>Enter</kbd> (or <kbd>F3</kbd> / <kbd>Shift</kbd> <kbd>F3</kbd>) jump to the next or previous match and scroll it into view;
- attachment names are searched too;
- <kbd>Esc</kbd> clears the search, and pressing it again returns you to the note.

Open a card from the main search and its Find box is already filled in, so you land right on the word you searched for. Click **Edit card** and you keep your place.

<p align="center">
  <img src="docs/screenshots/find-in-card.png" alt="A long travel itinerary with every occurrence of 'hotel' highlighted and the current match in orange" width="920">
</p>

### 9. Attach files

In edit mode, drop files anywhere on the card, paste an image, or click **Add files** (an empty card shows a drop zone). Images get a preview and open full size in a gallery (use the arrow keys); other files can be downloaded again at any time.

Attachments are stored encrypted in the folder next to your vault (`MyVault files`), not inside the vault file, so a large attachment doesn't slow down every save.

<p align="center">
  <img src="docs/screenshots/attachments.png" alt="The end of a note, a divider, then the Attachments section with an image preview and a PDF" width="920">
</p>

### 10. Trash and undo <sup>new in 2.0</sup>

Deleting a card or a board moves it to **Trash**, and a notification offers **Undo (Ctrl+Z)**. Restore items from Trash at any time in the next 30 days, or delete them forever. A deleted board comes back with its cards.

<p align="center">
  <img src="docs/screenshots/trash.png" alt="The Trash list with three cards and a board, Restore and Delete forever buttons, and a 'Card moved to Trash' notification with Undo" width="920">
</p>

### 11. Version history and drafts <sup>new in 2.0</sup>

Every time you save a changed card, its previous version is kept. Click the clock icon in an open card to see its **last 10 versions**, preview them, and restore or delete one.

While you edit, RedactPad keeps an **encrypted draft** every few seconds. If the app closes, the PC crashes or the vault locks before you save, a banner shows **Unsaved changes in N cards** the next time you unlock. Click **Review** to restore or discard each draft.

<p align="center">
  <img src="docs/screenshots/card-history.png" alt="Version history of a budget card: four earlier versions with word changes, and a preview of the selected version" width="49%">
  <img src="docs/screenshots/drafts.png" alt="The 'Unsaved changes in 2 cards' banner with Review and Dismiss buttons above the Travel board" width="49%">
</p>

### 12. Password health <sup>new in 2.0</sup>

Settings → Vault → **Check** lists passwords that are **weak**, **reused** on another card, or **old** (not changed for over a year). They're checked on your computer and never shown in the list. Click **Open** to go to the card and fix it.

<p align="center">
  <img src="docs/screenshots/password-health.png" alt="Password health: 6 passwords, 1 weak, 2 reused, 2 old, with the affected cards listed" width="920">
</p>

### 13. Import, export and share <sup>new in 2.0</sup>

From a card's right-click menu or its ⋯ menu:

- **Export as Markdown…** or **Export as PDF…** saves a readable copy. The file is not encrypted, so RedactPad warns you first. Secret fields are left out unless you include them, and redacted text is blacked out unless you turn that off.
- **Share securely…** creates a password-protected `.rpshare` file with the card and, if you like, its attachments. Send the file and tell the password separately; the recipient opens it in RedactPad 2.0 with Settings → Import → Shared card. RedactPad suggests a strong password; yours must be at least 10 characters and rated Good or better.

<p align="center">
  <img src="docs/screenshots/share.png" alt="The Share securely dialog: include secret fields and attachments, and a generated password for the file" width="920">
</p>

To bring notes in, use Settings → Vault → **Import**: passwords from a CSV file exported by Chrome, Edge, Firefox, Bitwarden, KeePass, LastPass or 1Password; notes from `.txt` and `.md` files; or a shared card. Delete the CSV file afterwards, since it contains your passwords unencrypted.

### 14. Privacy mode and locking

Click the eye icon in the top bar or press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>H</kbd> to blur card titles and lists. Point at a card to read it. Handy when someone is looking over your shoulder or you're sharing your screen.

RedactPad also locks:

- after 1 to 30 minutes of inactivity (a countdown appears 30 seconds before);
- when you minimize it (optional);
- when Windows locks or the PC goes to sleep (on by default; unsaved edits are kept as an encrypted draft);
- instantly with the **panic hotkey**, which locks and minimizes even when RedactPad is in the background. Choose <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F12</kbd> or <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F9</kbd> in Settings → Locking.

<p align="center">
  <img src="docs/screenshots/privacy.png" alt="Privacy mode: card titles and board names blurred except the card under the mouse" width="920">
</p>

### 15. Settings

Settings are stored inside your encrypted vault, so they travel with it. They're grouped into four tabs:

- **General:** theme, formatted notes, 2FA codes, and how far ahead cards count as due soon.
- **Locking:** auto-lock, lock when minimized, lock when Windows locks or the PC sleeps, and the panic hotkey.
- **Privacy:** privacy mode, blur when the window loses focus, block screen capture, and how soon copied text is cleared.
- **Vault:** change password, export an encrypted backup, restore a daily backup, password health, import, shortcuts and About.

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Settings dialog, Vault tab: change password, export encrypted backup, daily backups, password health, import, shortcuts and about" width="560">
</p>

### 16. Dark mode

Pick **Dark** in Settings, or **Auto** to follow Windows.

<p align="center">
  <img src="docs/screenshots/dark.png" alt="The Travel board in dark mode" width="49%">
  <img src="docs/screenshots/dark-card.png" alt="A formatted card open in dark mode, with Find in card highlighting 'hotel'" width="49%">
</p>

---

## Keyboard shortcuts

Press <kbd>?</kbd> in the app to see this list.

| Action | Shortcut |
|---|---|
| New card | <kbd>Ctrl</kbd> <kbd>N</kbd> |
| Jump to a card or board | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| Search all boards / find in an open card | <kbd>Ctrl</kbd> <kbd>F</kbd> |
| Next / previous match | <kbd>Enter</kbd> / <kbd>Shift</kbd> <kbd>Enter</kbd> |
| Save card (in editor) | <kbd>Ctrl</kbd> <kbd>S</kbd> |
| Redact selected text (in editor) | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>R</kbd> |
| Undo the last delete | <kbd>Ctrl</kbd> <kbd>Z</kbd> |
| Focus the newest notification | <kbd>F6</kbd> |
| Lock vault | <kbd>Ctrl</kbd> <kbd>L</kbd> |
| Panic: lock and minimize | Not set by default; choose <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F12</kbd> or <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F9</kbd> in Settings → Locking |
| Settings | <kbd>Ctrl</kbd> <kbd>,</kbd> |
| Toggle privacy mode | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>H</kbd> |
| Close dialog / panel | <kbd>Esc</kbd> |
| This list | <kbd>?</kbd> |

Right-click a card (or press the menu key) for more actions. <kbd>Ctrl</kbd> <kbd>Z</kbd> undoes a delete when you aren't typing in a text field. The panic hotkey works while the vault is unlocked, even when RedactPad isn't the active window.

---

## How your notes are protected

- **Key derivation:** scrypt (N = 65536, r = 8, p = 1) with a random 16-byte salt turns your password into a 256-bit key. These settings are built into the app and never read from the file, so a tampered vault can't weaken them.
- **Encryption:** the vault's contents are encrypted with AES-256-GCM and a fresh random 12-byte IV on every save. The GCM tag detects tampering, and a separate check tells a wrong password apart from a damaged file.
- **Attachments:** each attachment is a separate file in `MyVault files/attachments`, encrypted with AES-256-GCM under its **own random 256-bit key**. Those keys are stored only inside the encrypted vault. Attachment files are written once and never changed afterwards. Changing your password re-encrypts the vault with a new salt and key.
- **The key stays out of the UI.** The window drops your password as soon as the vault opens; the derived key lives only in Electron's main process and is wiped when you lock.
- **Careful writes:** each save goes to a temporary file that is flushed to disk before it replaces the vault. If a vault is ever found damaged (for example after a crash), RedactPad recovers it from the unfinished save or the newest daily backup that opens, and keeps the damaged copy. If another copy of RedactPad changed the vault in the meantime, saving pauses instead of overwriting it.
- **Backups:** the first save of each day also writes a daily backup to `MyVault files/backups`; the 7 newest are kept. Restoring one keeps a copy of the current vault for 30 days first. Backups are encrypted like the vault, and a backup made before a password change opens with the old password.
- **Careful cleanup:** RedactPad only deletes attachment files in the vault's own folder, and only when nothing (no card, version, draft or Trash item) has used them for more than 30 days and they are older than every kept backup. If anything is missing or unclear, nothing is deleted.
- **Hardened Electron:** context isolation, sandboxed renderer, a strict Content-Security-Policy, no navigation or new windows, every permission request denied, DevTools disabled in packaged builds, and only one instance at a time (so two windows can't overwrite the same vault). PDF export renders in a separate, throwaway window with JavaScript and network access turned off.
- **Clipboard:** copied passwords and codes are cleared after 30 seconds at most, and the clipboard is wiped when you lock or quit. RedactPad only clears it if it still holds what RedactPad put there. Windows clipboard history (<kbd>Win</kbd> <kbd>V</kbd>) keeps its own copy.
- **Offline:** no accounts, servers or telemetry. Links in your notes open in your browser only after you confirm.

---

## Build from source

*For developers only. Everyone else can just [download the exe](#download).*

You need Windows and [Node.js](https://nodejs.org/) LTS.

```bash
npm install
```

```bash
npm start
```

```bash
npm test
```

```bash
npm run dist:win
```

`npm start` runs the app in development mode. `npm test` runs the vault, main-process and bridge tests. `npm run dist:win` builds the portable app into `dist/` (`RedactPad-Portable-2.1.0.exe`).

<details>
<summary>Project layout</summary>

```text
src/
  main.js        Electron main process: window, locking, dialogs, clipboard, PDF export and file access
  vault.js       vault format v3: encryption, attachment folder, backups, recovery, cleanup, upgrade, share files
  preload.js     the small, safe bridge between the window and the main process
  renderer.js    the core interface (vanilla JavaScript, no framework)
  boot.js        starts the interface
  style.css      light and dark themes
  index.html     page shell with the Content-Security-Policy
  features/      one .js and one .css file per 2.0 feature area:
                   organize  smart lists, due dates, Ctrl+K, board emoji and order
                   trash     Trash, undo and daily backup restore
                   import    CSV, text and shared-card import; Vaults on this drive
                   fields    templates, secret fields, 2FA codes, password health
                   notes     formatted notes and redaction
                   history   version history and encrypted drafts
                   export    Markdown, PDF and secure share
test/            vault, main-process and bridge contract tests (node --test)
assets/          app icon and logo
docs/            README screenshots and logo variants
```

</details>

---

## Upgrading from 1.x

Open your 1.x vault in RedactPad 2.0 and enter your password. RedactPad asks before it changes anything:

> This vault was made by RedactPad 1.x. Upgrade it to open it in 2.0? Afterwards RedactPad 1.x can't open it. A copy of the current file is kept for 30 days in the folder next to it.

Click **Upgrade and open**. RedactPad then:

1. creates the vault's folder (`MyVault files`) next to the vault file;
2. moves your attachments out of the vault file into that folder, each encrypted with its own key;
3. saves the vault in the 2.0 format, with the same password;
4. keeps the original file as `MyVault before 2.0.enc` in `MyVault files/backups`, and moves an old `MyVault.enc.bak` there as `MyVault 1.x safety copy.enc`. Both are deleted after 30 days.

Your notes, boards, settings and attachments carry over. If you still need a copy for RedactPad 1.x, copy the `.enc` file somewhere else **before** you upgrade.

---

## FAQ

<details>
<summary><b>I forgot my password. Can I get my notes back?</b></summary>

No. There is no back door and nothing is stored online, which is the point of RedactPad. Keep your password in a safe place and export encrypted backups regularly.
</details>

<details>
<summary><b>Where are my notes stored?</b></summary>

Your vault is a file plus a folder with the same name, side by side wherever you created it:

- `MyVault.enc` holds your notes, settings, Trash, history and drafts;
- `MyVault files` holds your encrypted attachments (`attachments`) and daily backups (`backups`).

The folder is created the first time it's needed, for your first attachment or daily backup. Settings → Vault → Daily backups → **Show folder** opens it.
</details>

<details>
<summary><b>How do I move or back up my vault?</b></summary>

Copy **the vault file and its folder together** (`MyVault.enc` and `MyVault files`), or use Settings → Vault → **Export encrypted backup**. That creates a `RedactPad backup YYYY-MM-DD` folder with your vault file and its attachments, ready to copy anywhere.

If you copy only the `.enc` file to another place, your notes come along but the attachments don't, so copy the folder too. If you rename the vault file or make a copy of it in the same folder, RedactPad copies (never moves) the attachments it uses into a folder with the new name when you unlock it.
</details>

<details>
<summary><b>What are daily backups?</b></summary>

The first time you save on a given day, RedactPad also saves a backup in `MyVault files/backups`. The last 7 days you used RedactPad are kept. To go back, use Settings → Vault → Daily backups → **Restore…**; your current vault is kept for 30 days first, in case you change your mind. Deleted notes stay in these backups for up to 7 days.
</details>

<details>
<summary><b>Can I run it from a USB stick?</b></summary>

Yes. The Windows build is a single portable `.exe` that needs no installation. Keep it, your vault file and the vault's folder on the stick. When you start RedactPad from the stick, the welcome screen lists the vaults next to it under **Vaults on this drive**, and new vaults are suggested there too. If the stick is removed while a vault is open, RedactPad tells you it can't save and offers **Retry** and **Locate vault…**.
</details>

<details>
<summary><b>Does it work on macOS or Linux?</b></summary>

RedactPad is built and packaged for Windows. It's an Electron app, so `npm start` can run it on macOS or Linux for development, but only the Windows portable build is provided.
</details>

<details>
<summary><b>Can older versions open my vault?</b></summary>

No. RedactPad 2.0 opens vaults from every 1.x version, but upgrades them to the 2.0 format after asking, and 1.x can't open the result. A copy of the original file is kept in the vault's folder for 30 days. See [Upgrading from 1.x](#upgrading-from-1x).
</details>

<details>
<summary><b>How large can attachments be?</b></summary>

Up to 25 MB per file. Attachments are stored in the vault's folder, not inside the vault file, so they don't slow down saving.
</details>

<details>
<summary><b>Is it safe to keep 2FA secrets next to my passwords?</b></summary>

It's convenient, but it means one vault holds both factors: anyone with your vault and its password has both. That's why 2FA codes are off by default; turn them on in Settings → General if you want them.
</details>

---

## Changelog

### 2.1.0

- **Board titles:** split a board into titled groups (for example Facebook and Instagram), each with its own cards; the default "No title" group can be renamed.
- **Sections in a card:** several logins, bank cards or other groups of fields in one card, each under its own title; edit mode now also shows the card-type chips.
- **Custom card colors:** pick any color with the new color picker swatch.
- **Card titles** are centered in the tile; the board name (in search results) sits at the bottom.
- **Due date** is optional and added from **Add field → Due date**; cards that already have one still show it.
- **Welcome screen:** "Create a new vault" leads on first run; once a vault has been opened on this computer, "I already have an encrypted vault" leads.
- **Removed:** tags (the editor, sidebar list, tile chips, `#tag` search and export line). Existing tags stay in the vault data but are no longer shown.

### 2.0.0

**Your vault is now a file plus a folder.** Attachments and daily backups live in `MyVault files` next to `MyVault.enc`. 1.x vaults are upgraded after asking, and a copy of the original is kept for 30 days. See [Upgrading from 1.x](#upgrading-from-1x).

- **Organize:** tags and smart lists (Pinned, Recently edited, With attachments, Due soon, Trash); due dates with badges and an unlock reminder; <kbd>Ctrl</kbd> <kbd>K</kbd> quick switcher; board emoji and drag-to-reorder boards.
- **Write:** formatted notes with headings, lists, tickable checklists, quotes, code and links; inline `||redaction||` with <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>R</kbd>; a formatting toolbar.
- **Passwords and secrets:** card templates (Login, Bank card, Wi-Fi, ID / passport, License key); masked secret fields; 2FA codes (TOTP); password health.
- **Never lose work:** Trash for 30 days with Undo (<kbd>Ctrl</kbd> <kbd>Z</kbd>); the last 10 versions of every card; encrypted drafts recovered after a crash or lock; daily backups with restore; recovery of damaged vaults; saving pauses instead of overwriting when another copy of RedactPad changed the vault.
- **Locking:** lock when Windows locks or the PC sleeps; a panic hotkey that locks and minimizes from anywhere.
- **Import, export and share:** CSV import from browsers, Bitwarden, KeePass, LastPass and 1Password; text and Markdown notes import; export a card as Markdown or PDF; secure `.rpshare` files to share a card with another RedactPad user.
- **Storage and USB:** attachments in a separate encrypted store, each with its own key, so saves stay fast; the welcome screen lists the vaults next to the app on a USB stick; **Export encrypted backup** now creates a folder with the vault and its attachments.
- **Security:** vault format v3 with fixed scrypt settings and a password check; all permission requests denied; PDF export in an isolated window with scripts off; the clipboard is cleared only if it still holds RedactPad's copy, and on lock and quit.
- **Polish:** <kbd>F6</kbd> focuses the newest notification, notifications with a button pause while you point at them, and Settings has four tabs (General, Locking, Privacy, Vault).
- **Removed:** the `.bak` copy next to the vault, replaced by daily backups in the vault's folder.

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
