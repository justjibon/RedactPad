const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, powerMonitor, globalShortcut, session: electronSession } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const vault = require("./vault.js");

/* RedactPad 2.0 main process: window, IPC (spec section 2), one FIFO queue for every session operation,
   lock requests with deadlines, hardening, PDF printing, portable vaults, dialogs and the clipboard.
   All crypto and file formats live in vault.js; its `state` is opaque here and never reaches the renderer. */

const MB = 1024 * 1024;
const ID = /^[0-9a-f]{32}$/;
const PANIC_KEYS = ["CommandOrControl+Shift+F12", "CommandOrControl+Shift+F9"];
const DEADLINE = { panic: 1000, sleep: 2000, screen: 2000, quit: 2000 };
const PDF_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
const PROGRESS_OPS = ["upgrade", "adopt", "export", "restore"];
const GENERIC = "Something went wrong. Try again.";
const BAD_INPUT = "RedactPad received an invalid request. Try again.";
const LOCKED = { ok: false, code: "locked", error: "Vault is locked." };
const CHOOSE_AGAIN = { ok: false, error: "Choose the file again." };

/* ---------- Small helpers ---------- */
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const str = (v, max, min = 0) => typeof v === "string" && v.length >= min && v.length <= max;
const isVaultData = d => isObj(d) && Array.isArray(d.boards);
const bad = (error = BAD_INPUT) => ({ ok: false, error });
class Locked extends Error {}
// A VaultError carries a user-facing sentence and a code; anything else stays generic (no paths, no stacks).
function failure(e, extra = {}) {
  if (e instanceof Locked) return { ...LOCKED, ...extra };
  if (e && (e.name === "VaultError" || (vault.VaultError && e instanceof vault.VaultError)) && typeof e.message === "string")
    return { ok: false, error: e.message, ...(typeof e.code === "string" ? { code: e.code } : {}), ...extra };
  return { ok: false, error: GENERIC, code: "io", ...extra };
}
const errText = v => typeof v === "string" ? v : v && typeof v.message === "string" ? v.message : GENERIC;
const zero = b => { try { if (b && typeof b.fill === "function") b.fill(0); } catch { /* ignore */ } };
const isMissing = e => e?.code === "missing";
const MISSING = { ok: false, error: "missing", code: "missing" };

// Default names for save dialogs: a plain basename, no separators or control characters, at most 120 characters.
function safeBase(name, fallback = "file") {
  let n = String(name ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/[\\/:*?"<>|]/g, "-").replace(/^[\s.]+|[\s.]+$/g, "");
  if (!n) n = fallback;
  if (n.length > 120) { const ext = path.extname(n); n = ext.length > 1 && ext.length <= 16 ? n.slice(0, 120 - ext.length) + ext : n.slice(0, 120); }
  return n;
}
const stripExt = (n, exts) => String(n ?? "").replace(new RegExp(`\\.(${exts})$`, "i"), "");

/* ---------- Window ---------- */
let win = null;
let allowClose = false;
let quitting = false;

function send(channel, payload) {
  try { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload); } catch { /* renderer gone */ }
}
const fromApp = e => !!win && !win.isDestroyed() && e?.sender === win.webContents;
// Every handler: only the app window may call, arguments are validated inside, nothing ever throws into the renderer.
const h = (fn, fallback) => async (e, ...args) => {
  if (!fromApp(e)) return fallback !== undefined ? fallback : bad();
  try { return await fn(...args); } catch (err) { return fallback !== undefined ? fallback : failure(err); }
};

function createWindow() {
  allowClose = false;
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 650, useContentSize: true, // the minimum applies to the page, not the frame
    backgroundColor: "#f7f7fa",
    show: false,
    title: "RedactPad",
    icon: path.join(__dirname, "../assets/redactpad-icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false,
      devTools: !app.isPackaged
    }
  });
  win.removeMenu();
  win.once("ready-to-show", () => win && win.show());
  win.loadFile(path.join(__dirname, "index.html"));
  // Closing while unlocked: ask the renderer to lock (drafts + final save), then close for real after the lock or the deadline.
  win.on("close", e => {
    if (allowClose || !session) return;
    e.preventDefault();
    requestLock("quit");
  });
  win.webContents.on("render-process-gone", () => endSession()); // nobody left to hold the vault open
  win.on("closed", () => { win = null; });
}
function closeForReal() {
  allowClose = true;
  if (win && !win.isDestroyed()) win.close();
}

// Hardening for every web contents (app window and PDF windows): no new windows, navigation, redirects or webviews.
app.on("web-contents-created", (_, wc) => {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", e => e.preventDefault());
  wc.on("will-redirect", e => e.preventDefault());
  wc.on("will-attach-webview", e => e.preventDefault());
});

// One RedactPad at a time (two instances writing the same vault is how data gets lost).
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    electronSession.defaultSession.setPermissionRequestHandler((_, __, cb) => cb(false));
    electronSession.defaultSession.setPermissionCheckHandler(() => false);
    powerMonitor.on("suspend", () => { if (lockOnSleep) requestLock("sleep"); });
    powerMonitor.on("lock-screen", () => { if (lockOnSleep) requestLock("screen"); });
    createWindow();
  });
}
app.on("before-quit", () => { quitting = true; clipboardWipe(); });
app.on("will-quit", () => { try { globalShortcut.unregisterAll(); } catch { /* ignore */ } });
app.on("window-all-closed", () => { endSession(); clipboardWipe(); if (process.platform !== "darwin" || quitting) app.quit(); });

/* ---------- Path allow-list [S10]: only paths main handed out in this run ---------- */
const handedOut = new Set();
const hand = p => { if (typeof p === "string" && p) handedOut.add(path.resolve(p)); return p; };
const allowed = p => str(p, 4096, 1) && !p.includes("\0") && handedOut.has(path.resolve(p));

/* ---------- Session + FIFO queue [D9] ----------
   Every session operation (save, store, read, GC, export, restore, change password, share, lock) runs through one
   promise chain. An operation is bound to the session when main RECEIVES it (spec 4: saves received before the wipe
   complete), even if it waits in the queue behind a slow one; a request that arrives after vault:lock or after the
   wipe fails with "locked". If the deadline ends the session while bound operations remain, the state is zeroed as
   soon as the last of them finishes; long ones (export, GC) stop at their next safe point (opts.cancelled). */
let session = null; // { file, state, storeName, busy, closing, dead, wiped, timers }
let queue = Promise.resolve();
const endWaiters = new Set();
function enqueue(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}
function withSession(fn) {
  const s = session;
  if (!s || s.closing) return Promise.reject(new Locked());
  s.busy++;
  return enqueue(async () => {
    try { if (s.wiped) throw new Locked(); return await fn(s); }
    finally { if (--s.busy === 0 && s.dead) wipeState(s); }
  });
}
const cancelled = s => () => s.dead; // long vault operations stop at a safe point once the session has ended
const needSession = () => { if (!session) throw new Locked(); return session; };
// Runs fn in the queue only if session `s0` (captured before a native dialog) is still the live session: a lock (panic,
// sleep, idle) or another unlock while the dialog was open makes it fail with "locked", so nothing is written after a lock.
const withSameSession = (s0, fn) => withSession(s => { if (s !== s0 || s.dead) throw new Locked(); return fn(s); });
function wipeState(s) {
  if (s.wiped) return;
  s.wiped = true;
  try { const r = vault.wipe(s.state); if (r && typeof r.catch === "function") r.catch(() => {}); } catch { /* ignore */ }
  s.state = null;
}
function startSession(file, state, storeName) {
  endSession();
  const s = session = { file, state, storeName: typeof storeName === "string" ? storeName : "", busy: 0, closing: false, dead: false, wiped: false, timers: [] };
  // GC 30 s after unlock and every 24 h while unlocked, through the queue.
  const gc = () => { if (session === s) withSession(x => vault.gc(x.state, { cancelled: cancelled(x) })).catch(() => {}); };
  const t1 = setTimeout(gc, 30e3), t2 = setInterval(gc, 24 * 3600e3);
  t1.unref?.(); t2.unref?.();
  s.timers.push(t1, t2);
}
function endSession() {
  const s = session;
  if (!s) { lockFinished(); return false; }
  session = null;
  s.dead = true;
  for (const t of s.timers) clearTimeout(t);
  if (!s.busy) wipeState(s);
  setPanicKey("");
  for (const fn of [...endWaiters]) fn();
  lockFinished();
  return true;
}
// Resolves once session `s` is gone: the wipe is queued behind earlier operations, or forced after `ms`
// (0 = no own deadline: a pending lock request's deadline applies) without waiting for the queue.
function wipeWhenDone(s, ms) {
  return new Promise(resolve => {
    if (session !== s) return resolve();
    const t = ms ? setTimeout(() => { if (session === s) endSession(); }, ms) : null;
    const done = () => { clearTimeout(t); endWaiters.delete(done); resolve(); };
    endWaiters.add(done);
    enqueue(() => { if (session === s) endSession(); });
  });
}

/* ---------- Lock requests [S5] ---------- */
let lockOnSleep = true;
let pendingLock = null; // { reason, acked, thenClose, timer }
let panicMinTimer = null;
// In-flight vault:open / vault:create requests. A lock request while one runs (sleep, lock screen, panic, quit) cancels
// the unlock: when it finishes, its new state is wiped and it answers "locked".
const opening = new Set();

function requestLock(reason) {
  for (const o of opening) o.reason = o.reason || reason;
  if (reason === "panic") { clipboardWipe(); armPanicMinimize(); }
  if (!session || !win || win.isDestroyed()) {
    if (opening.size) send("app:lock-request", reason); // the unlock in flight is cancelled: the renderer shows why
    if (reason === "quit") closeForReal();
    return;
  }
  if (pendingLock) {
    if (reason === "quit") pendingLock.thenClose = true;
    if (reason === "panic" && pendingLock.reason !== "panic") { // a panic tightens a lock already in progress
      clearTimeout(pendingLock.timer);
      pendingLock.reason = "panic";
      pendingLock.timer = setTimeout(lockDeadline, DEADLINE.panic);
      send("app:lock-request", "panic");
    }
    return;
  }
  pendingLock = { reason, acked: false, thenClose: reason === "quit", timer: setTimeout(lockDeadline, DEADLINE[reason]) };
  send("app:lock-request", reason);
}
// The renderer didn't lock in time (hung, crashed or busy): wipe the session ourselves and tell it.
function lockDeadline() {
  const p = pendingLock;
  if (!p) return;
  if (session && !p.acked) send("app:locked", p.reason);
  endSession();
  lockFinished();
}
function lockFinished() {
  const p = pendingLock;
  if (!p) return;
  pendingLock = null;
  clearTimeout(p.timer);
  if (p.thenClose) closeForReal();
}
function armPanicMinimize() {
  clearTimeout(panicMinTimer);
  panicMinTimer = setTimeout(panicMinimize, 250);
}
function panicMinimize() {
  clearTimeout(panicMinTimer);
  panicMinTimer = null;
  try { if (win && !win.isDestroyed()) win.minimize(); } catch { /* ignore */ }
}

/* ---------- Panic hotkey (registered while unlocked) ---------- */
let panicKey = "";
function setPanicKey(key) {
  if (key === panicKey) return true;
  if (panicKey) { try { globalShortcut.unregister(panicKey); } catch { /* ignore */ } panicKey = ""; }
  if (!key) return true;
  let ok = false;
  try { ok = globalShortcut.register(key, () => requestLock("panic")) !== false; } catch { ok = false; }
  if (ok) panicKey = key;
  return ok;
}

/* ---------- Progress ---------- */
const progress = op => (p, total) => {
  const m = p && typeof p === "object" ? p : { op, done: p, total };
  send("app:progress", { op: PROGRESS_OPS.includes(m.op) ? m.op : op, done: Number(m.done) || 0, total: Number(m.total) || 0 });
};

/* ---------- Portable vaults (F18) ---------- */
function portableDir() {
  const d = process.env.PORTABLE_EXECUTABLE_DIR || (app.isPackaged ? path.dirname(process.execPath) : "");
  return d && path.isAbsolute(d) ? d : "";
}
async function listPortable() {
  const dir = portableDir();
  if (!dir) return [];
  let names;
  try { names = await fs.promises.readdir(dir); } catch { return []; }
  const found = [];
  for (const name of names) {
    if (!/\.enc$/i.test(name)) continue;
    const p = path.join(dir, name);
    try { const st = await fs.promises.stat(p); if (st.isFile()) found.push({ p, name, size: st.size, mtime: st.mtimeMs }); } catch { /* skip */ }
  }
  found.sort((a, b) => b.mtime - a.mtime);
  const out = [];
  for (const f of found.slice(0, 32)) {
    if (out.length >= 8) break;
    let info = null;
    try { info = await vault.inspect(f.p); } catch { /* never fatal */ }
    if (info && (info.kind === "vault" || info.kind === "old")) out.push({ path: hand(f.p), name: f.name, size: f.size, mtime: f.mtime, kind: info.kind });
  }
  return out;
}

/* ---------- Dialog helpers ---------- */
const ENC = [{ name: "Encrypted vaults", extensions: ["enc"] }];
async function pickExistingVault(title, defaultPath) {
  const r = await dialog.showOpenDialog(win, {
    title, properties: ["openFile"], ...(defaultPath ? { defaultPath } : {}),
    filters: [...ENC, { name: "All files", extensions: ["*"] }]
  });
  return r.canceled || !r.filePaths?.[0] ? null : hand(r.filePaths[0]);
}
async function pickSavePath(opts) {
  const r = await dialog.showSaveDialog(win, opts);
  return r.canceled || !r.filePath ? null : r.filePath;
}

/* ---------- Vault IPC ---------- */
ipcMain.handle("vault:choose-existing", h(async () => pickExistingVault("Choose an encrypted RedactPad vault", portableDir() || undefined), null));
ipcMain.handle("vault:choose-new", h(async () => {
  const dir = portableDir();
  const p = await pickSavePath({
    title: "Create a new encrypted vault", defaultPath: dir ? path.join(dir, "RedactPad-vault.enc") : "RedactPad-vault.enc",
    buttonLabel: "Create vault", filters: ENC
  });
  if (!p) return null;
  return hand(path.extname(p).toLowerCase() === ".enc" ? p : p + ".enc");
}, null));
ipcMain.handle("vault:exists", h(async file => allowed(file) && fs.existsSync(file), false));
ipcMain.handle("vault:portable", h(listPortable, []));

// Runs an open/create through the queue; a lock request that arrives meanwhile wins (the new state is wiped).
async function unlockOp(fn) {
  const op = { reason: "" };
  opening.add(op);
  try {
    return await enqueue(async () => {
      endSession();
      return fn(r => {
        if (!op.reason) return false;
        try { if (r?.state) vault.wipe(r.state); } catch { /* ignore */ }
        return true;
      });
    });
  } finally { opening.delete(op); }
}

ipcMain.handle("vault:create", h(async (file, password, data) => {
  if (!allowed(file)) return CHOOSE_AGAIN;
  if (!str(password, 4096, 1) || !isVaultData(data)) return bad();
  return unlockOp(async interrupted => {
    const r = await vault.create(file, password, data, {});
    if (interrupted(r)) return LOCKED;
    startSession(file, r.state, r.storeName);
    return { ok: true, storeName: session.storeName };
  });
}));

ipcMain.handle("vault:open", h(async (file, password, opts) => {
  if (!allowed(file)) return CHOOSE_AGAIN;
  if (!str(password, 4096, 1) || (opts != null && !isObj(opts))) return bad();
  const upgrade = opts?.upgrade === true;
  return unlockOp(async interrupted => {
    const r = await vault.open(file, password, { upgrade, onProgress: progress(upgrade ? "upgrade" : "adopt") });
    if (interrupted(r)) return LOCKED;
    if (r.needsUpgrade) {
      const n = r.needsUpgrade;
      return { ok: true, needsUpgrade: { from: n.from, attachments: Number(n.attachments) || 0, bytes: Number(n.bytes) || 0 } };
    }
    startSession(file, r.state, r.storeName);
    const out = { ok: true, data: r.data, storeName: session.storeName, missing: Array.isArray(r.missing) ? r.missing : [] };
    for (const k of ["recovered", "upgraded", "adopted"]) if (r[k]) out[k] = r[k];
    return out;
  });
}));

ipcMain.handle("vault:save", h(async (data, opts) => {
  if (!isVaultData(data) || (opts != null && !isObj(opts))) return bad();
  const force = opts?.force === true;
  return withSession(async s => {
    const r = await vault.save(s.state, data, { force });
    const out = { ok: true, at: r?.at ?? Date.now() };
    if (r?.backup) out.backup = r.backup;
    if (r?.backupError) out.backupError = errText(r.backupError);
    return out;
  });
}));

ipcMain.handle("vault:locate", h(async () => {
  const s0 = needSession();
  const file = await pickExistingVault("Locate your vault", path.dirname(s0.file));
  if (!file) return { ok: false, canceled: true };
  return withSession(async s => {
    const r = await vault.relocate(s.state, file);
    s.file = file;
    if (typeof r?.storeName === "string" && r.storeName) s.storeName = r.storeName;
    return { ok: true, file };
  });
}));

ipcMain.handle("vault:change-password", h(async (oldPw, newPw, data) => {
  if (!str(oldPw, 4096, 1) || !str(newPw, 4096, 1) || !isVaultData(data)) return bad();
  return withSession(async s => { await vault.changePassword(s.state, oldPw, newPw, data); return { ok: true }; });
}));

ipcMain.handle("vault:export-backup", h(async () => {
  needSession();
  const r = await dialog.showOpenDialog(win, { title: "Choose a folder for the encrypted backup", buttonLabel: "Export here", properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
  const dest = r.filePaths[0];
  return withSession(async s => ({ ok: true, folder: await vault.exportBackup(s.state, dest, { onProgress: progress("export"), cancelled: cancelled(s) }) }));
}));

ipcMain.handle("backup:list", h(async () => {
  try {
    return await withSession(async s => {
      const r = await vault.listBackups(s.state);
      const list = Array.isArray(r) ? r : Array.isArray(r?.backups) ? r.backups : [];
      return { ok: true, backups: list.map(b => ({ name: b.name, kind: b.kind, date: b.date, savedAt: b.savedAt, size: b.size })) };
    });
  } catch (e) { return failure(e, { backups: [] }); }
}));

const backupName = n => str(n, 255, 1) && !/[\\/\u0000-\u001f]/.test(n) && n !== "." && n !== "..";
ipcMain.handle("backup:restore", h(async (name, password) => {
  if (!backupName(name) || (password != null && !str(password, 4096, 1))) return bad();
  return withSession(async s => {
    const r = await vault.restoreBackup(s.state, name, password || undefined, { onProgress: progress("restore") });
    if (r?.needsPassword) return { ok: true, needsPassword: true }; // spec 2: the renderer asks for the backup's password
    return { ok: true, data: r.data, ...(Array.isArray(r.missing) ? { missing: r.missing } : {}) };
  });
}));

async function revealFolder(sub, emptyText) {
  const s = needSession();
  if (!s.storeName || path.basename(s.storeName) !== s.storeName) return bad(emptyText);
  const folder = path.join(path.dirname(s.file), s.storeName, ...sub);
  if (!fs.existsSync(folder)) return bad(emptyText);
  const err = await shell.openPath(folder);
  return err ? bad("Could not open the folder.") : { ok: true };
}
ipcMain.handle("backup:show", h(() => revealFolder(["backups"], "There are no backups yet. The first one is made after your next save.")));
ipcMain.handle("store:show", h(() => revealFolder([], "This vault's folder doesn't exist yet. It is created when you add the first attachment or when the first daily backup is made.")));

ipcMain.handle("vault:lock", h(async () => {
  clipboardWipe();
  const s = session;
  if (!s) { lockFinished(); return true; }
  s.closing = true; // requests received from now on fail with "locked"; those received before still complete
  if (pendingLock) { pendingLock.acked = true; await wipeWhenDone(s, 0); } // the request's deadline still bounds the wipe
  else await wipeWhenDone(s, DEADLINE.quit);
  return true;
}, true));

ipcMain.on("app:lock-covered", e => { if (fromApp(e) && panicMinTimer) panicMinimize(); });

/* ---------- Attachments ---------- */
const MAX_ATTACH = 25 * MB;
const EXT_MIME = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json", ".zip": "application/zip",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
const mimeOf = p => vault.normMime(EXT_MIME[path.extname(p).toLowerCase()] || "application/octet-stream");

// Files already stored are always returned (the renderer must reference them), even if a later file fails.
ipcMain.handle("att:pick", h(async () => {
  const files = [], skipped = [];
  try {
    needSession();
    const r = await dialog.showOpenDialog(win, { title: "Attach files to note", properties: ["openFile", "multiSelections"] });
    if (r.canceled || !r.filePaths?.length) return { ok: true, files, skipped };
    for (const p of r.filePaths) {
      const name = vault.cleanName(path.basename(p));
      let buf;
      try {
        const st = await fs.promises.stat(p);
        if (!st.isFile()) { skipped.push({ name, reason: "unreadable" }); continue; }
        if (st.size > MAX_ATTACH) { skipped.push({ name, reason: "too-large" }); continue; }
        buf = await fs.promises.readFile(p);
      } catch { skipped.push({ name, reason: "unreadable" }); continue; }
      if (buf.length > MAX_ATTACH) { zero(buf); skipped.push({ name, reason: "too-large" }); continue; }
      try { files.push(await withSession(s => vault.storeAttachment(s.state, name, mimeOf(p), buf))); }
      catch (e) { if (e instanceof Locked) throw e; skipped.push({ name, reason: "unreadable" }); }
      finally { zero(buf); }
    }
    return { ok: true, files, skipped };
  } catch (e) { return failure(e, { files, skipped }); }
}));

ipcMain.handle("att:store", h(async (name, mime, bytes) => {
  if (!str(name, 4096) || (mime != null && typeof mime !== "string") || !(bytes instanceof Uint8Array)) return bad();
  if (bytes.byteLength > MAX_ATTACH) return bad("File is larger than 25 MB.");
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const att = await withSession(s => vault.storeAttachment(s.state, vault.cleanName(name || "file"), vault.normMime(str(mime, 255) ? mime : ""), buf));
  return { ok: true, att };
}));

ipcMain.handle("att:read", h(async id => {
  if (!str(id, 32) || !ID.test(id)) return bad();
  try {
    return await withSession(async s => {
      const b = await vault.readAttachment(s.state, id);
      const data = Buffer.from(b).toString("base64");
      zero(b);
      return { ok: true, data };
    });
  } catch (e) { return isMissing(e) ? MISSING : failure(e); }
}));

// The attachment is decrypted only after the Save dialog closes, and only if the vault wasn't locked meanwhile.
ipcMain.handle("att:save", h(async (id, name) => {
  if (!str(id, 32) || !ID.test(id) || !str(name, 4096)) return bad();
  const s0 = needSession();
  const file = await pickSavePath({ title: "Save attachment", defaultPath: safeBase(name) });
  if (!file) return { ok: false, canceled: true };
  try {
    return await withSameSession(s0, async s => {
      const buf = await vault.readAttachment(s.state, id);
      try { await vault.writeFileSafe(file, buf); } finally { zero(buf); }
      return { ok: true, file };
    });
  } catch (e) { return isMissing(e) ? MISSING : failure(e); }
}));

// Legacy: inline base64 attachment data.
ipcMain.handle("file:save", h(async (name, data) => {
  if (!str(name, 4096) || !str(data, 36 * MB) || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return false;
  const s0 = needSession();
  const file = await pickSavePath({ title: "Save attachment", defaultPath: safeBase(name) });
  if (!file) return false;
  return withSameSession(s0, async () => {
    const buf = Buffer.from(data, "base64");
    try { await vault.writeFileSafe(file, buf); } finally { zero(buf); }
    return true;
  });
}, false));

/* ---------- Import (F15) [S14] ---------- */
const IMPORT = {
  csv: { title: "Import passwords from a CSV file", filters: [{ name: "CSV files", extensions: ["csv"] }], max: 10 * MB, tooBig: "too large (over 10 MB)" },
  text: { title: "Import notes from text files", filters: [{ name: "Text files", extensions: ["txt", "md", "markdown"] }], max: 1 * MB, tooBig: "too large for a note — attach it instead" }
};
const IMPORT_FAIL = { ok: false, error: GENERIC, files: [], skipped: [] };
ipcMain.handle("import:read", h(async kind => {
  const k = typeof kind === "string" && Object.hasOwn(IMPORT, kind) ? IMPORT[kind] : null;
  if (!k) return { ...bad(), files: [], skipped: [] };
  if (!session) return { ...LOCKED, files: [], skipped: [] };
  const r = await dialog.showOpenDialog(win, { title: k.title, properties: ["openFile", "multiSelections"], filters: k.filters });
  if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true, files: [], skipped: [] };
  const files = [], skipped = [];
  let total = 0;
  for (const [i, p] of r.filePaths.entries()) {
    const name = vault.cleanName(path.basename(p));
    if (i >= 50) { skipped.push({ name, reason: "more than 50 files at once" }); continue; }
    try {
      const st = await fs.promises.stat(p);
      if (!st.isFile()) { skipped.push({ name, reason: "unreadable" }); continue; }
      if (st.size > k.max) { skipped.push({ name, reason: k.tooBig }); continue; }
      if (total + st.size > 20 * MB) { skipped.push({ name, reason: "over the 20 MB import limit" }); continue; }
      const buf = await fs.promises.readFile(p);
      if (buf.length > k.max || total + buf.length > 20 * MB) { skipped.push({ name, reason: k.tooBig }); continue; }
      total += buf.length;
      files.push({ name, text: new TextDecoder("utf-8").decode(buf).replace(/^﻿/, "") });
    } catch { skipped.push({ name, reason: "unreadable" }); }
  }
  return { ok: true, files, skipped };
}, IMPORT_FAIL));

/* ---------- Export a card (F16) [S2] ---------- */
// Prints renderer-made HTML in a throwaway in-memory session: no scripts, no network, nothing but rp-pdf: is loaded.
async function renderPdf(html) {
  const ses = electronSession.fromPartition("rp-pdf-" + crypto.randomUUID()); // no "persist:" prefix: in memory only
  ses.setPermissionRequestHandler((_, __, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !String(d.url).startsWith("rp-pdf:") }));
  const url = "rp-pdf://export/card.html";
  ses.protocol.handle("rp-pdf", req => req.url === url
    ? new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": PDF_CSP } })
    : new Response("", { status: 404 }));
  const w = new BrowserWindow({
    show: false, width: 794, height: 1123,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webviewTag: false, spellcheck: false, devTools: false }
  });
  let timer;
  try {
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", e => e.preventDefault());
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("PDF export timed out")), 30e3); });
    await Promise.race([w.loadURL(url), timeout]);
    return Buffer.from(await Promise.race([w.webContents.printToPDF({ pageSize: "A4", printBackground: true }), timeout]));
  } finally {
    clearTimeout(timer);
    try { w.destroy(); } catch { /* ignore */ }
    try { ses.protocol.unhandle("rp-pdf"); } catch { /* ignore */ }
    try { ses.clearStorageData().catch(() => {}); } catch { /* ignore */ }
  }
}

ipcMain.handle("export:card", h(async opts => {
  if (!isObj(opts) || !["md", "pdf"].includes(opts.format) || !str(opts.name, 4096) || typeof opts.content !== "string") return bad();
  if (opts.content.length > 20 * MB || Buffer.byteLength(opts.content, "utf8") > 20 * MB) return bad("This card is too big to export.");
  const s0 = needSession();
  const md = opts.format === "md";
  const file = await pickSavePath({
    title: md ? "Export as Markdown" : "Export as PDF",
    defaultPath: safeBase(stripExt(opts.name, "md|pdf"), "card") + (md ? ".md" : ".pdf"),
    filters: [md ? { name: "Markdown", extensions: ["md"] } : { name: "PDF", extensions: ["pdf"] }]
  });
  if (!file) return { ok: false, canceled: true };
  if (session !== s0 || s0.closing || s0.dead) return LOCKED; // locked while the Save dialog was open
  const buf = md ? Buffer.from(opts.content, "utf8") : await renderPdf(opts.content);
  try { return await withSameSession(s0, async () => { await vault.writeFileSafe(file, buf); return { ok: true, file }; }); }
  finally { zero(buf); }
}));

/* ---------- Secure share (F17) ---------- */
const SHARE_FILTER = [{ name: "RedactPad share files", extensions: ["rpshare"] }];
const CARD_KEYS = ["title", "body", "color", "template", "fields", "tags", "due"];
const pickCard = c => Object.fromEntries(CARD_KEYS.filter(k => c[k] !== undefined).map(k => [k, c[k]]));

ipcMain.handle("share:export", h(async (card, password) => {
  if (!isObj(card) || !str(password, 4096)) return bad();
  if (password.length < 10) return bad("Share passwords need at least 10 characters.");
  const atts = card.attachments ?? [];
  if (!Array.isArray(atts) || atts.length > 50 || !atts.every(a => isObj(a) && str(a.id, 32) && ID.test(a.id))) return bad();
  if (atts.reduce((n, a) => n + (Number(a.size) || 0), 0) > 100 * MB) return bad("This card is too big to share (attachments over 100 MB). Turn off Include attachments.");
  const s0 = needSession();
  const file = await pickSavePath({ title: "Save share file", defaultPath: safeBase(stripExt(card.title, "rpshare"), "card") + ".rpshare", filters: SHARE_FILTER });
  if (!file) return { ok: false, canceled: true };
  return withSameSession(s0, async s => {
    const files = [];
    try {
      for (const a of atts) {
        const name = vault.cleanName(str(a.name, 4096) ? a.name : "");
        let data;
        try { data = await vault.readAttachment(s.state, a.id); }
        catch (e) { if (isMissing(e)) return bad(`The file for “${name}” is missing. Turn off Include attachments to share the card without it.`); throw e; }
        files.push({ name, mime: vault.normMime(str(a.mime, 255) ? a.mime : ""), size: data.length, data });
      }
      await vault.writeShare(file, { ...pickCard(card), attachments: files }, password, {});
      return { ok: true, file };
    } finally { for (const f of files) zero(f.data); }
  });
}));

ipcMain.handle("share:pick", h(async () => {
  const r = await dialog.showOpenDialog(win, { title: "Open a shared card", properties: ["openFile"], filters: [...SHARE_FILTER, { name: "All files", extensions: ["*"] }] });
  return r.canceled || !r.filePaths?.[0] ? { ok: false, canceled: true } : { ok: true, file: hand(r.filePaths[0]) };
}));

ipcMain.handle("share:open", h(async (file, password) => {
  if (!allowed(file)) return CHOOSE_AGAIN;
  if (!str(password, 4096, 1)) return bad();
  return withSession(async s => {
    const c = await vault.readShare(file, password);
    const list = Array.isArray(c?.attachments) ? c.attachments : [];
    const atts = [];
    try {
      for (const a of list) atts.push(await vault.storeAttachment(s.state, vault.cleanName(a.name), vault.normMime(a.mime), a.data));
    } finally { for (const a of list) zero(a.data); }
    return { ok: true, card: { ...pickCard(isObj(c) ? c : {}), attachments: atts } };
  });
}));

/* ---------- Lock options (F4) ---------- */
ipcMain.handle("lock:options", h(async o => {
  if (!isObj(o) || typeof o.lockOnSleep !== "boolean" || !(o.panicKey === "" || PANIC_KEYS.includes(o.panicKey))) return { ...bad(), panicKey };
  if (!session) return { ...LOCKED, panicKey: "" };
  lockOnSleep = o.lockOnSleep;
  if (setPanicKey(o.panicKey)) return { ok: true, panicKey };
  return { ok: true, panicKey: "", warning: "That hotkey is used by another app." };
}));

/* ---------- Links, clipboard, window ---------- */
ipcMain.handle("link:open", h(async url => {
  const href = vault.safeExternalUrl(url);
  if (!href) return false;
  await shell.openExternal(href);
  return true;
}, false));

let clipTimer = null;
let lastCopied = "";
// Clears the clipboard only if it still holds what RedactPad put there.
function clipboardWipe() {
  clearTimeout(clipTimer);
  clipTimer = null;
  try { if (lastCopied && clipboard.readText() === lastCopied) clipboard.clear(); } catch { /* ignore */ }
  lastCopied = "";
}
ipcMain.handle("clipboard:copy", h(async (text, clearAfterSec) => {
  if (!str(text, 10 * MB) || (clearAfterSec != null && !(Number.isFinite(clearAfterSec) && clearAfterSec >= 0 && clearAfterSec <= 86400))) return false;
  clearTimeout(clipTimer);
  lastCopied = text;
  clipboard.writeText(text);
  if (clearAfterSec > 0) clipTimer = setTimeout(clipboardWipe, clearAfterSec * 1000);
  return true;
}, false));

ipcMain.handle("window:protect", h(async on => {
  if (win) win.setContentProtection(on === true); // blocks screenshots / screen-share capture (Windows, macOS)
  return on === true;
}, false));
ipcMain.handle("app:version", h(async () => app.getVersion(), ""));

// Only the developer's site can be opened externally, and only over https.
ipcMain.handle("app:open-site", h(async () => { await shell.openExternal("https://justjibon.com"); return true; }, false));
