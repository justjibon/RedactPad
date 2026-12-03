const { app, BrowserWindow, ipcMain, dialog, clipboard, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);

/* ---------- Window ---------- */
let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 650,
    backgroundColor: "#f7f7fa",
    show: false,
    title: "RedactPad",
    icon: path.join(__dirname, "../assets/redactpad-icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      devTools: !app.isPackaged
    }
  });
  win.removeMenu();
  win.once("ready-to-show", () => win.show());
  win.loadFile(path.join(__dirname, "index.html"));

  // Hardening: never navigate away or open extra windows from inside the app.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", e => e.preventDefault());
  win.on("closed", () => { win = null; });
}

// One RedactPad at a time (two instances writing the same vault is how data gets lost).
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(createWindow);
}
app.on("window-all-closed", () => { wipeSession(); if (process.platform !== "darwin") app.quit(); });

/* ---------- Crypto ----------
   Vault format v2: {v:2, kdf:{N,r,p}, salt, iv, tag, data}
   v1 vaults (scrypt defaults, N=16384) are still readable and are upgraded on the next save.
   The derived key lives only in this (main) process while unlocked; the renderer
   drops the password as soon as the vault is open. */
const KDF_V1 = { N: 16384, r: 8, p: 1 };
const KDF_V2 = { N: 65536, r: 8, p: 1 };
const keyFor = (password, salt, k) =>
  scrypt(password, salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 });

let session = null; // { file, key, salt, kdf, legacy, password, backedUp }
function wipeSession() {
  if (session?.key) session.key.fill(0);
  session = null;
}

function seal(data, key, salt, kdf) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  return JSON.stringify({
    v: 2, kdf, salt: salt.toString("base64"), iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"), data: enc.toString("base64")
  });
}
async function unseal(raw, password) {
  const box = JSON.parse(raw);
  const kdf = box.kdf || KDF_V1;
  const salt = Buffer.from(box.salt, "base64");
  const key = await keyFor(password, salt, kdf);
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(box.iv, "base64"));
  d.setAuthTag(Buffer.from(box.tag, "base64"));
  const data = JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, "base64")), d.final()]).toString("utf8"));
  return { data, key, salt, kdf, legacy: !box.kdf };
}

function writeVault(file, text) {
  // Windows can't reliably rename over an existing file: temp -> copy -> remove temp.
  const temp = file + ".tmp";
  fs.writeFileSync(temp, text);
  fs.copyFileSync(temp, file);
  fs.unlinkSync(temp);
}

/* ---------- Vault IPC ---------- */
ipcMain.handle("vault:choose-existing", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Choose an encrypted RedactPad vault", properties: ["openFile"],
    filters: [{ name: "Encrypted vaults", extensions: ["enc"] }, { name: "All files", extensions: ["*"] }]
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
ipcMain.handle("vault:choose-new", async () => {
  const r = await dialog.showSaveDialog(win, {
    title: "Create a new encrypted vault", defaultPath: "RedactPad-vault.enc",
    buttonLabel: "Create vault", filters: [{ name: "Encrypted vaults", extensions: ["enc"] }]
  });
  if (r.canceled || !r.filePath) return null;
  return path.extname(r.filePath).toLowerCase() === ".enc" ? r.filePath : r.filePath + ".enc";
});
ipcMain.handle("vault:exists", (_, file) => Boolean(file && fs.existsSync(file)));

ipcMain.handle("vault:create", async (_, file, password, data) => {
  try {
    const salt = crypto.randomBytes(16);
    const key = await keyFor(password, salt, KDF_V2);
    fs.writeFileSync(file, seal(data, key, salt, KDF_V2), { flag: "wx" });
    wipeSession();
    session = { file, key, salt, kdf: KDF_V2, legacy: false, password: null, backedUp: true };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.code === "EEXIST" ? "A vault already exists in this folder. Choose it and unlock it." : e.message };
  }
});

ipcMain.handle("vault:open", async (_, file, password) => {
  try {
    const r = await unseal(fs.readFileSync(file, "utf8"), password);
    wipeSession();
    // Legacy vaults are re-keyed with the stronger KDF on the first save (needs the password once more).
    session = { file, key: r.key, salt: r.salt, kdf: r.kdf, legacy: r.legacy, password: r.legacy ? password : null, backedUp: false };
    return { ok: true, data: r.data };
  } catch {
    return { ok: false, error: "Could not unlock this vault. Check your password and try again." };
  }
});

ipcMain.handle("vault:save", async (_, data) => {
  if (!session) return { ok: false, error: "Vault is locked." };
  try {
    if (session.legacy && session.password) {
      const salt = crypto.randomBytes(16);
      const key = await keyFor(session.password, salt, KDF_V2);
      session.key.fill(0);
      Object.assign(session, { key, salt, kdf: KDF_V2, legacy: false, password: null });
    }
    // Keep one safety copy of the vault exactly as it was when this session started.
    if (!session.backedUp && fs.existsSync(session.file)) {
      try { fs.copyFileSync(session.file, session.file + ".bak"); } catch { /* non-fatal */ }
      session.backedUp = true;
    }
    writeVault(session.file, seal(data, session.key, session.salt, session.kdf));
    return { ok: true, at: Date.now() };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle("vault:change-password", async (_, oldPw, newPw, data) => {
  if (!session) return { ok: false, error: "Vault is locked." };
  try {
    // A legacy session still holds the original password; otherwise re-derive and compare.
    const check = await keyFor(oldPw, session.salt, session.kdf);
    const same = check.length === session.key.length && crypto.timingSafeEqual(check, session.key);
    check.fill(0);
    if (!same) return { ok: false, error: "Current password is incorrect." };
    const salt = crypto.randomBytes(16);
    const key = await keyFor(newPw, salt, KDF_V2);
    writeVault(session.file, seal(data, key, salt, KDF_V2));
    session.key.fill(0);
    Object.assign(session, { key, salt, kdf: KDF_V2, legacy: false, password: null });
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle("vault:export-backup", async () => {
  if (!session) return { ok: false, error: "Vault is locked." };
  const stamp = new Date().toISOString().slice(0, 10);
  const r = await dialog.showSaveDialog(win, {
    title: "Export encrypted backup", defaultPath: `RedactPad-backup-${stamp}.enc`,
    filters: [{ name: "Encrypted vaults", extensions: ["enc"] }]
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  try { fs.copyFileSync(session.file, r.filePath); return { ok: true, file: r.filePath }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle("vault:lock", () => { wipeSession(); clipboardWipe(); return true; });

/* ---------- Files ---------- */
const MIME = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".pdf": "application/pdf", ".txt": "text/plain",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};
const MAX_ATTACH = 25 * 1024 * 1024;
ipcMain.handle("file:read", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], title: "Attach files to note" });
  if (r.canceled) return { files: [], skipped: [] };
  const files = [], skipped = [];
  for (const p of r.filePaths) {
    const size = fs.statSync(p).size;
    if (size > MAX_ATTACH) { skipped.push(path.basename(p)); continue; }
    files.push({ name: path.basename(p), size, data: fs.readFileSync(p).toString("base64"), mime: MIME[path.extname(p).toLowerCase()] || "application/octet-stream" });
  }
  return { files, skipped };
});
ipcMain.handle("file:save", async (_, name, data) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: name, title: "Save attachment" });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, Buffer.from(data, "base64"));
  return true;
});

/* ---------- Privacy helpers ---------- */
let clipTimer = null;
let lastCopied = "";
function clipboardWipe() {
  clearTimeout(clipTimer);
  try { if (lastCopied && clipboard.readText() === lastCopied) clipboard.clear(); } catch { /* ignore */ }
  lastCopied = "";
}
ipcMain.handle("clipboard:copy", (_, text, clearAfterSec) => {
  clearTimeout(clipTimer);
  lastCopied = String(text ?? "");
  clipboard.writeText(lastCopied);
  if (clearAfterSec > 0) clipTimer = setTimeout(clipboardWipe, clearAfterSec * 1000);
  return true;
});
ipcMain.handle("window:protect", (_, on) => {
  if (win) win.setContentProtection(Boolean(on)); // blocks screenshots / screen-share capture (Windows, macOS)
  return Boolean(on);
});
ipcMain.handle("app:version", () => app.getVersion());

// Only the developer's site can be opened externally, and only over https.
ipcMain.handle("app:open-site", async () => { await shell.openExternal("https://justjibon.com"); return true; });
