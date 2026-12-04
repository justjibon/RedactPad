// In-memory stand-in for src/vault.js (spec 3.0 API) used by test/main.test.js.
// It follows the same function names, arguments, return shapes and VaultError codes; behavior is simplified.
// Controls: fv.delays[name] = ms, fv.fail[name] = {code, message} (one-shot), fv.calls (ordered log with start/end markers).
// Like the real one, gc and exportBackup stop at a safe point (code "locked", logged "cancel:<name>") once opts.cancelled() is true.
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");

class VaultError extends Error {
  constructor(code, message) { super(message); this.name = "VaultError"; this.code = code; }
}
const clone = x => JSON.parse(JSON.stringify(x));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

function createFakeVault() {
  const fv = {
    VaultError,
    vaults: new Map(),   // file -> { password, data, id, old, store: Map(id -> Buffer), backups: [{name, kind, date, savedAt, size, data, password}] }
    shares: new Map(),   // file -> { card, password }
    calls: [], delays: {}, fail: {}, wiped: [], written: []
  };
  const log = (...a) => fv.calls.push(a.join(":"));
  async function step(name, state, opts) {
    log("start", name);
    const cancelled = typeof opts?.cancelled === "function" ? opts.cancelled : null;
    if (fv.delays[name] && !cancelled) await sleep(fv.delays[name]);
    else if (fv.delays[name]) { // checkpoints every 20 ms
      for (const t0 = Date.now(); Date.now() - t0 < fv.delays[name];) {
        if (cancelled()) { log("cancel", name); throw new VaultError("locked", "The vault is locked."); }
        await sleep(Math.min(20, fv.delays[name]));
      }
    }
    if (state && (!state.key || state.key.every(b => b === 0))) throw new Error("fake vault: used a wiped key in " + name);
    const f = fv.fail[name];
    if (f) { delete fv.fail[name]; log("end", name); throw new VaultError(f.code, f.message); }
  }
  const end = name => log("end", name);
  const rec = state => fv.vaults.get(state.file);
  const newState = file => ({ file, key: crypto.randomBytes(32) });

  fv.seed = (file, password, data, extra = {}) => {
    const v = { password, data: clone(data), id: crypto.randomBytes(8).toString("hex"), old: false, store: new Map(), backups: [], ...extra };
    fv.vaults.set(path.resolve(file), v);
    return v;
  };

  fv.open = async (file, password, { upgrade = false, onProgress } = {}) => {
    await step("open");
    const v = fv.vaults.get(path.resolve(file));
    if (!v) { end("open"); throw new VaultError("notvault", "This file is not a RedactPad vault."); }
    if (v.password !== password) { end("open"); throw new VaultError("password", "Could not unlock this vault. Check your password and try again."); }
    if (v.old && !upgrade) { end("open"); return { needsUpgrade: { from: 2, attachments: 1, bytes: 1234 } }; }
    let upgraded;
    if (v.old) { onProgress && onProgress({ op: "upgrade", done: 1, total: 2 }); onProgress && onProgress({ op: "upgrade", done: 2, total: 2 }); v.old = false; upgraded = { from: 2, backup: "vault before 2.0.enc" }; }
    end("open");
    return { state: newState(path.resolve(file)), data: clone(v.data), storeName: path.basename(file, ".enc") + " files", missing: v.missing || [], ...(upgraded ? { upgraded } : {}) };
  };
  fv.create = async (file, password, data) => {
    await step("create");
    const f = path.resolve(file);
    if (fv.vaults.has(f)) { end("create"); throw new VaultError("exists", "A vault already exists in this folder. Choose it and unlock it."); }
    fv.seed(f, password, data);
    end("create");
    return { state: newState(f), storeName: path.basename(file, ".enc") + " files" };
  };
  fv.save = async (state, data, { force = false } = {}) => {
    await step("save", state);
    if (!isObj(data) || !Array.isArray(data.boards)) { end("save"); throw new VaultError("damaged", "Nothing to save."); }
    rec(state).data = clone(data);
    end("save");
    return { at: Date.now(), ...(force ? { forced: true } : {}) };
  };
  fv.changePassword = async (state, oldPw, newPw, data) => {
    await step("changePassword", state);
    const v = rec(state);
    if (v.password !== oldPw) { end("changePassword"); throw new VaultError("password", "Current password is incorrect."); }
    v.password = newPw; v.data = clone(data);
    end("changePassword");
  };
  fv.storeAttachment = async (state, name, mime, bytes) => {
    await step("storeAttachment", state);
    const id = crypto.randomBytes(16).toString("hex");
    rec(state).store.set(id, Buffer.from(bytes));
    end("storeAttachment");
    return { id, name, size: bytes.length, mime };
  };
  fv.readAttachment = async (state, id) => {
    await step("readAttachment", state);
    end("readAttachment");
    const b = /^[0-9a-f]{32}$/.test(id) && rec(state).store.get(id);
    if (!b) throw new VaultError("missing", "This attachment's file is missing.");
    return Buffer.from(b);
  };
  fv.gc = async (state, opts) => { fv.gcOpts = opts; await step("gc", state, opts); end("gc"); return { deleted: [] }; };
  fv.listBackups = async state => {
    await step("listBackups", state); end("listBackups");
    return rec(state).backups.map(({ name, kind, date, savedAt, size }) => ({ name, kind, date, savedAt, size }));
  };
  fv.restoreBackup = async (state, name, password, { onProgress } = {}) => {
    await step("restoreBackup", state);
    end("restoreBackup");
    const v = rec(state), b = v.backups.find(x => x.name === name);
    if (!b) throw new VaultError("backup", "That backup wasn't found.");
    if (b.password && b.password !== v.password) {
      if (!password) return { needsPassword: true };
      if (password !== b.password) throw new VaultError("password", "Could not unlock this backup. Check the password and try again.");
    }
    onProgress && onProgress({ op: "restore", done: 1, total: 1 });
    v.data = clone(b.data);
    return { data: clone(b.data) };
  };
  fv.exportBackup = async (state, destDir, opts = {}) => {
    const { onProgress } = opts;
    await step("exportBackup", state, opts);
    onProgress && onProgress({ op: "export", done: 1, total: 1 });
    end("exportBackup");
    return path.join(destDir, "RedactPad backup 2026-12-04");
  };
  fv.relocate = async (state, file) => {
    await step("relocate", state);
    end("relocate");
    const v = fv.vaults.get(path.resolve(file));
    if (!v || v.id !== rec(state).id) throw new VaultError("mismatch", "This is a different vault. Choose the file you were working on.");
    state.file = path.resolve(file);
    return { storeName: path.basename(file, ".enc") + " files" };
  };
  fv.inspect = async file => {
    try {
      const st = await fs.promises.stat(file);
      const head = (await fs.promises.readFile(file)).subarray(0, 4096).toString("utf8");
      const v = Number((/"v":(\d+)/.exec(head) || [])[1] || 0);
      const kind = /"type":"card"/.test(head) ? "share" : v === 3 ? "vault" : (v === 1 || v === 2) ? "old" : /^\{"salt"/.test(head) ? "old" : "unknown";
      return { kind, v, size: st.size, mtime: st.mtimeMs };
    } catch { return { kind: "unknown", v: 0, size: 0, mtime: 0 }; }
  };
  fv.writeShare = async (file, card, password) => {
    await step("writeShare");
    end("writeShare");
    if (typeof password !== "string" || password.length < 10) throw new VaultError("password", "Share passwords need at least 10 characters.");
    fv.shares.set(path.resolve(file), { password, card: { ...clone({ ...card, attachments: [] }), attachments: card.attachments.map(a => ({ ...a, data: Buffer.from(a.data) })) } });
  };
  fv.readShare = async (file, password) => {
    await step("readShare");
    end("readShare");
    const s = fv.shares.get(path.resolve(file));
    if (!s || s.password !== password) throw new VaultError("password", "Wrong password, or this is not a RedactPad share file.");
    return { ...clone({ ...s.card, attachments: [] }), attachments: s.card.attachments.map(a => ({ ...a, data: Buffer.from(a.data) })) };
  };
  fv.wipe = state => { if (state?.key) state.key.fill(0); fv.wiped.push(state); log("wipe"); };
  fv.writeFileSafe = async (target, buffer) => {
    await step("writeFileSafe");
    await fs.promises.writeFile(target, buffer);
    fv.written.push(target);
    end("writeFileSafe");
  };
  fv.refsOf = data => {
    const out = new Set();
    const walk = x => { if (Array.isArray(x)) x.forEach(walk); else if (isObj(x)) for (const [k, v] of Object.entries(x)) { if (k === "attachments" && Array.isArray(v)) v.forEach(a => a && typeof a.id === "string" && out.add(a.id)); walk(v); } };
    walk(data);
    return out;
  };
  fv.normMime = m => typeof m === "string" && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(m) && m.length <= 100 ? m.toLowerCase() : "application/octet-stream";
  fv.cleanName = n => String(n ?? "").replace(/[\u0000-\u001f\u007f\\/]/g, "").slice(0, 255) || "file";
  fv.safeExternalUrl = raw => {
    if (typeof raw !== "string" || raw.length > 2048 || /[\u0000-\u001f\u007f]/.test(raw)) return null;
    let u;
    try { u = new URL(raw.trim()); } catch { return null; }
    if (u.protocol === "http:" || u.protocol === "https:") return u.hostname && !u.username && !u.password ? u.href : null;
    if (u.protocol === "mailto:") {
      const keep = ["subject", "body", "cc"].filter(k => u.searchParams.has(k)).map(k => `${k}=${encodeURIComponent(u.searchParams.get(k))}`);
      return "mailto:" + decodeURIComponent(u.pathname) + (keep.length ? "?" + keep.join("&") : "");
    }
    return null;
  };
  return fv;
}

module.exports = { createFakeVault, VaultError };
