"use strict";
/* RedactPad vault module (format v3): crypto, vault file, companion folder ("store"), GC, migration,
   recovery, daily backups, export folder and share files. Pure Node (no electron); every function that
   touches the disk is async. Errors are VaultError {code, message} with a user-facing sentence.

   state (opaque to main; only this module reads or changes it):
     file, dir, name, base   absolute vault path, its folder, file name, name without ".enc"
     key, salt               KEK (Buffer, zeroed by wipe) and the salt it was derived with
     vaultId                 32 hex, from the header / sys
     sys                     {vaultId, keys:{id:b64}, stores:[names], orphans:{id:ms}, created, savedAt, upgradedAt?}
     ownStore                name of this vault's own companion folder (may not exist yet: created lazily)
     lastIv                  base64 "iv" of the vault bytes we last read or wrote (conflict check)
     lastData                the renderer data last opened or saved (GC, export, restore work from it)
     adoptFailed             adoption at unlock could not copy everything (GC stays off)
     lastBackupDay           "YYYY-MM-DD" of the last daily backup written or found this session
     wiped                   true after wipe(); every operation then fails with code "locked"

   Ownership (data safety): a vault writes and garbage-collects only its OWN store, whose store.json names
   this vault id AND this file name. Other stores are read-only fallbacks; referenced files found only there
   are copied (never moved) into the own store at unlock. GC re-checks everything right before deleting and
   also keeps every file referenced by any other vault file with the same id in the same folder. */

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const MB = 1048576, DAY = 864e5;
const KDF3 = Object.freeze({ N: 65536, r: 8, p: 1 });
const KDF1 = Object.freeze({ N: 16384, r: 8, p: 1 });
const LIMITS = Object.freeze({ vault: 64 * MB, old: 2048 * MB, share: 150 * MB, att: 25 * MB, shareTotal: 100 * MB, shareCount: 50, rpa: 256 * MB });
const ID_RE = /^[0-9a-f]{32}$/;
const TMP_RE = /\.[0-9a-f]{8}\.tmp$/;
const DAILY_RE = /^(.+) (\d{4}-\d{2}-\d{2})\.enc$/;
const RESTORE_RE = /^(.+) (\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2}) before restore(?: \(\d+\))?\.enc$/;
const PRE2_RE = /^.+ (?:before 2\.0|1\.x safety copy)(?: \(\d+\))?\.enc$/;
const RETRY = new Set(["EPERM", "EACCES", "EBUSY"]);
const ORPHAN_MS = 30 * DAY, SAFETY_MS = 30 * DAY;

/* Test-only fault injection (production never sets these):
   rename(tmp, target), copy(tmp, target), link(tmp, target), write(fileHandle, buf, target), statfs(dir) -> {bavail, bsize},
   retryBudget (ms), afterUpgradeStep(n) (throw to simulate a crash after step n),
   birthtime(stats) -> ms (emulate a file system with or without birth times). */
const hooks = {};

/* ---------- errors ---------- */
const MSG = {
  password: "Could not unlock this vault. Check your password and try again.",
  damaged: "This vault file is damaged and no backup could be opened.",
  newer: "This file was made by a newer or unknown version of RedactPad.",
  backup: "This is a daily backup. Open your vault, then use Settings → Daily backups → Restore.",
  readonly: "RedactPad 2.0 needs to update this vault but can't write to this folder. Copy the vault to a folder you can change, then try again.",
  space: "There isn't enough free space on this drive.",
  notvault: "This file isn't a RedactPad vault.",
  io: "Could not read or write the file.",
  exists: "A vault already exists in this folder. Choose it and unlock it.",
  invalid: "Nothing was saved because the data looks invalid.",
  locked: "The vault is locked.",
  conflict: "This vault was changed by another copy of RedactPad.",
  "disk-full": "The disk is full.",
  "locked-file": "The vault file is in use by another program.",
  "missing-drive": "The vault's drive or folder isn't available.",
  "missing-file": "The vault file was deleted or moved.",
  "read-only": "The vault folder is read-only.",
  "too-big": "This vault is too large to save (over 64 MB).",
  "too-large": "This file is larger than 25 MB.",
  missing: "This attachment is missing.",
  mismatch: "This is a different vault.",
  share: "Wrong password, or this is not a RedactPad share file.",
  "share-too-big": "This card is too big to share (attachments over 100 MB). Turn off Include attachments.",
  "share-weak": "Share passwords must be at least 10 characters."
};
class VaultError extends Error {
  constructor(code, message) { super(message || MSG[code] || MSG.io); this.name = "VaultError"; this.code = code; }
}
const E = (code, message) => new VaultError(code, message);
const FS_CODE = { ENOSPC: "disk-full", EDQUOT: "disk-full", EBUSY: "locked-file", EPERM: "locked-file", ENOENT: "missing-drive", ENOTDIR: "missing-drive", ENODEV: "missing-drive", ENXIO: "missing-drive", EROFS: "read-only", EACCES: "read-only" };
const ioError = e => (e instanceof VaultError ? e : E(FS_CODE[e && e.code] || "io"));

/* ---------- small helpers ---------- */
const tnow = o => { const n = o && o.now; return typeof n === "function" ? n() : Number.isFinite(n) ? n : Date.now(); };
const pad = n => String(n).padStart(2, "0");
const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hhmm = t => { const d = new Date(t); return pad(d.getHours()) + pad(d.getMinutes()); };
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
const plainObj = v => isObj(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const randHex = n => crypto.randomBytes(n).toString("hex");
const sha256 = b => crypto.createHash("sha256").update(b).digest("hex");
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const caseless = process.platform === "win32" || process.platform === "darwin";
const sameName = (a, b) => typeof a === "string" && typeof b === "string" && (caseless ? a.toLowerCase() === b.toLowerCase() : a === b);
const progress = (fn, op, done, total) => { try { if (typeof fn === "function") fn({ op, done, total }); } catch { /* ignore */ } };
const validName = n => typeof n === "string" && n.length > 0 && n.length <= 255 && n !== "." && n !== ".." && !/[\\/:\u0000-\u001f\u007f]/.test(n);
const storeNameFor = (base, i) => (i === 1 ? `${base} files` : `${base} files (${i})`);
const baseOf = name => name.replace(/\.enc$/i, "") || name;
const live = st => { if (!st || st.wiped || !st.key) throw E("locked"); };
function b64(s, len) { // strict base64 -> Buffer (optionally of an exact length), else null
  if (typeof s !== "string" || s.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  const b = Buffer.from(s, "base64");
  return len == null || b.length === len ? b : null;
}
async function lstatSafe(p) { try { return await fsp.lstat(p); } catch { return null; } }
async function exists(p) { try { await fsp.lstat(p); return true; } catch (e) { return e.code !== "ENOENT" && e.code !== "ENOTDIR"; } }
async function readdirSafe(p) { try { return await fsp.readdir(p, { withFileTypes: true }); } catch { return []; } }
async function readHead(file, n = 4096) {
  const fh = await fsp.open(file, "r");
  try {
    const st = await fh.stat(), b = Buffer.alloc(Math.min(n, st.size));
    if (b.length) await fh.read(b, 0, b.length, 0);
    return { text: b.toString("utf8"), size: st.size, mtimeMs: st.mtimeMs, st };
  } finally { await fh.close(); }
}
async function readCapped(file, max) {
  const st = await fsp.lstat(file);
  if (!st.isFile() || st.size > max) throw E("io");
  return fsp.readFile(file);
}
// Every time we can see for a file: mtime and, where the file system keeps one, its birth time.
const fileTimes = st => { const b = hooks.birthtime ? hooks.birthtime(st) : st.birthtimeMs; return Number.isFinite(b) && b > 0 ? [st.mtimeMs, b] : [st.mtimeMs]; };
// Long operations stop at safe points once main ends the session (opts.cancelled() true): nothing half-written is kept.
const checkpoint = opts => { if (opts && typeof opts.cancelled === "function" && opts.cancelled()) throw E("locked"); };

/* ---------- pure helpers main needs ---------- */
function refsOf(data) { // every attachment id referenced anywhere (cards, history, trash, drafts, unknown keys)
  const out = new Set(), stack = [data];
  while (stack.length) {
    const v = stack.pop();
    if (!v || typeof v !== "object") continue;
    if (Array.isArray(v)) { for (const x of v) stack.push(x); continue; }
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (k === "attachments" && Array.isArray(x)) for (const a of x) if (isObj(a) && typeof a.id === "string" && ID_RE.test(a.id)) out.add(a.id);
      if (x && typeof x === "object") stack.push(x);
    }
  }
  return out;
}
function normMime(m) {
  if (typeof m !== "string") return "application/octet-stream";
  const t = m.split(";")[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/.test(t) ? t : "application/octet-stream";
}
function cleanName(n) {
  let s = (typeof n === "string" ? n : "").replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\\/]/g, "_").trim();
  if (s.length > 255) { s = s.slice(0, 255); if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1); s = s.trim(); }
  return !s || s === "." || s === ".." ? "file" : s;
}
const MAIL_RE = /^[\p{L}\p{N}._+\-]+@[\p{L}\p{N}\-]+(?:\.[\p{L}\p{N}\-]+)*$/u;
function mailList(s) { // "a@b.c, d@e.f" -> normalized string or null
  let raw; try { raw = decodeURIComponent(s); } catch { return null; }
  const list = raw.split(",").map(x => x.trim()).filter(Boolean);
  if (!list.every(a => MAIL_RE.test(a) && a.length <= 254)) return null;
  return list.map(a => a.replace(/[^\x21-\x7e]/gu, c => encodeURIComponent(c))).join(",");
}
function safeExternalUrl(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return null;
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(raw)) return null;
  let u; try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol === "http:" || u.protocol === "https:") {
    if (!u.hostname || u.username || u.password) return null;
    return u.href.length <= 2048 ? u.href : null;
  }
  if (u.protocol !== "mailto:") return null;
  const to = mailList(u.pathname);
  if (to == null) return null;
  const params = [];
  const pick = k => { for (const [n, v] of u.searchParams) if (n.toLowerCase() === k) return v; return null; };
  for (const k of ["subject", "body", "cc"]) {
    let v = pick(k);
    if (v == null) continue;
    if (k === "cc") { v = mailList(encodeURIComponent(v)); if (!v) continue; params.push("cc=" + v); }
    else params.push(k + "=" + encodeURIComponent(v));
  }
  if (!to && !params.length) return null;
  const href = "mailto:" + to + (params.length ? "?" + params.join("&") : "");
  return href.length <= 2048 ? href : null;
}

/* ---------- crypto ---------- */
function derive(password, salt, kdf) {
  return new Promise((res, rej) => crypto.scrypt(String(password), salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * MB }, (e, k) => (e ? rej(e) : res(k))));
}
function enc(key, plain, aad) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv, ct, tag: c.getAuthTag() };
}
function dec(key, iv, ct, tag, aad) { // Buffer or null
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    if (aad) d.setAAD(Buffer.from(aad));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]);
  } catch { return null; }
}
const kdfEq3 = k => isObj(k) && Object.keys(k).length === 3 && k.N === 65536 && k.r === 8 && k.p === 1;
const keyB64 = s => b64(s, 32);
function rpaSeal(id, key, bytes) { const r = enc(key, bytes, "rp:att:v1:" + id); return Buffer.concat([Buffer.from("RPA1"), r.iv, r.ct, r.tag]); }
function rpaOpen(buf, id, key) {
  if (!Buffer.isBuffer(buf) || buf.length < 32 || buf.toString("latin1", 0, 4) !== "RPA1" || !key) return null;
  return dec(key, buf.subarray(4, 16), buf.subarray(16, buf.length - 16), buf.subarray(buf.length - 16), "rp:att:v1:" + id);
}

/* ---------- vault file ---------- */
function headOf(s) { // fields from the first bytes of a file (fixed key order puts them early); null if not JSON-ish
  if (typeof s !== "string" || !/^\s*\{/.test(s)) return null;
  const g = re => { const x = re.exec(s); return x ? x[1] : undefined; };
  const v = g(/^\s*\{\s*"v"\s*:\s*(\d{1,9})\s*[,}]/);
  return {
    v: v == null ? undefined : +v, app: g(/"app"\s*:\s*"([^"\\]{0,64})"/), id: g(/"id"\s*:\s*"([0-9a-f]{32})"/),
    type: g(/"type"\s*:\s*"([a-z]{1,16})"/), salt: g(/"salt"\s*:\s*"([A-Za-z0-9+/=]{0,200})"/),
    iv: g(/"iv"\s*:\s*"([A-Za-z0-9+/=]{0,200})"/), kdf: /"kdf"\s*:/.test(s)
  };
}
function classify(h) {
  if (!h) return "unknown";
  if (h.app === "RedactPad" && h.type === "card") return "share";
  if (h.app === "RedactPad" && h.v >= 3) return "vault";
  if (!h.app && (h.v == null || h.v <= 2) && h.salt && h.iv) return "old";
  return "unknown";
}
function checkBox(box) { // parsed v3 header -> buffers, or null when malformed; throws "newer" before any scrypt
  if (!isObj(box)) return null;
  if (box.app === "RedactPad" && typeof box.v === "number" && box.v > 3) throw E("newer");
  if (box.v !== 3 || box.app !== "RedactPad" || typeof box.id !== "string" || !ID_RE.test(box.id)) return null;
  if (!kdfEq3(box.kdf)) throw E("newer");
  const c = box.chk;
  const p = { id: box.id, salt: b64(box.salt, 16), iv: b64(box.iv, 12), tag: b64(box.tag, 16), ct: b64(box.data), ivB64: box.iv,
    chk: isObj(c) ? { iv: b64(c.iv, 12), tag: b64(c.tag, 16), ct: b64(c.ct) } : null };
  if (!p.salt || !p.iv || !p.tag || !p.ct || !p.chk || !p.chk.iv || !p.chk.tag || !p.chk.ct) return null;
  return p;
}
const chkOk = (key, p) => { const r = dec(key, p.chk.iv, p.chk.ct, p.chk.tag, "rp:chk:v3"); return !!r && r.toString("utf8") === "RedactPad v3"; };
function cleanSys(sys, id) {
  if (!isObj(sys) || sys.vaultId !== id) return null;
  const keys = {}, orphans = {};
  for (const [k, v] of Object.entries(isObj(sys.keys) ? sys.keys : {})) if (ID_RE.test(k) && keyB64(v)) keys[k] = v;
  for (const [k, v] of Object.entries(isObj(sys.orphans) ? sys.orphans : {})) if (ID_RE.test(k) && Number.isFinite(v)) orphans[k] = v;
  const seen = {}; // backup file name -> when an unlock first saw it (safety copies age from this, 3.6)
  for (const [k, v] of Object.entries(isObj(sys.seen) ? sys.seen : {})) if (validName(k) && Number.isFinite(v)) seen[k] = v;
  const stores = [...new Set((Array.isArray(sys.stores) ? sys.stores : []).filter(validName))];
  const out = { ...sys, vaultId: id, keys, stores, orphans, seen, created: Number.isFinite(sys.created) ? sys.created : 0, savedAt: Number.isFinite(sys.savedAt) ? sys.savedAt : 0 };
  if (!Number.isFinite(sys.upgradedAt)) delete out.upgradedAt;
  return out;
}
function openPayload(key, p) { // decrypted {data, sys} or null
  const raw = dec(key, p.iv, p.ct, p.tag, "rp:data:v3");
  if (!raw) return null;
  try {
    const o = JSON.parse(raw.toString("utf8")), sys = cleanSys(o && o.sys, p.id);
    return sys && isObj(o.data) ? { data: o.data, sys } : null;
  } catch { return null; }
}
function seal(vaultId, key, salt, payloadJson) {
  const chk = enc(key, Buffer.from("RedactPad v3"), "rp:chk:v3"), d = enc(key, Buffer.from(payloadJson, "utf8"), "rp:data:v3");
  const iv = d.iv.toString("base64");
  const text = JSON.stringify({ v: 3, app: "RedactPad", id: vaultId, kdf: { N: 65536, r: 8, p: 1 }, salt: salt.toString("base64"), iv, tag: d.tag.toString("base64"),
    chk: { iv: chk.iv.toString("base64"), tag: chk.tag.toString("base64"), ct: chk.ct.toString("base64") }, data: d.ct.toString("base64") });
  return { buf: Buffer.from(text, "utf8"), iv };
}
const validData = d => plainObj(d) && Array.isArray(d.boards);

/* ---------- write protocol (3.3) ---------- */
async function copyInPlace(src, dst) {
  await fsp.copyFile(src, dst);
  const fh = await fsp.open(dst, "r+");
  try { await fh.sync(); } finally { await fh.close(); }
}
async function writeFileSafe(target, buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const tmp = `${target}.${randHex(4)}.tmp`;
  let fh = null, created = false;
  try {
    fh = await fsp.open(tmp, "wx"); created = true;
    if (hooks.write) await hooks.write(fh, buf, target); else await fh.writeFile(buf);
    await fh.sync(); await fh.close(); fh = null;
  } catch (e) {
    if (fh) await fh.close().catch(() => {});
    if (created) await fsp.unlink(tmp).catch(() => {});
    throw ioError(e);
  }
  const budget = Number.isFinite(hooks.retryBudget) ? hooks.retryBudget : 3000;
  let wait = 25, waited = 0, last;
  for (;;) {
    try { await (hooks.rename || fsp.rename)(tmp, target); return; }
    catch (e) { last = e; if (!RETRY.has(e.code) || waited >= budget) break; await sleep(wait); waited += wait; wait = Math.min(wait * 2, 400); }
  }
  if (RETRY.has(last.code)) {
    try { await (hooks.copy || copyInPlace)(tmp, target); }
    catch (e) { throw ioError(e); } // the tmp is kept: the target may be partly written and the tmp is a recovery candidate
    await fsp.unlink(tmp).catch(() => {});
    return;
  }
  await fsp.unlink(tmp).catch(() => {});
  throw ioError(last);
}
const eexist = () => Object.assign(new Error("file exists"), { code: "EEXIST" });
async function writeNew(target, buf) { // create-only and atomic: never overwrites, never leaves a partial file at `target`
  const tmp = `${target}.${randHex(4)}.tmp`;
  let fh = null, created = false;
  try {
    fh = await fsp.open(tmp, "wx"); created = true;
    if (hooks.write) await hooks.write(fh, buf, target); else await fh.writeFile(buf);
    await fh.sync(); await fh.close(); fh = null;
    try { await (hooks.link || fsp.link)(tmp, target); } // fails with EEXIST if the target exists
    catch (e) {
      if (e.code === "EEXIST") throw e;
      // no hard links on this drive (FAT/exFAT): rename, after checking that nothing is there
      if (await exists(target)) throw eexist();
      await (hooks.rename || fsp.rename)(tmp, target); created = false;
    }
  } catch (e) {
    if (fh) await fh.close().catch(() => {});
    if (created) await fsp.unlink(tmp).catch(() => {});
    throw e.code === "EEXIST" ? e : ioError(e);
  }
  if (created) await fsp.unlink(tmp).catch(() => {}); // the data is at `target`; a leftover tmp is removed by GC after a day
}
async function freeFile(dir, stem, ext) { // first "<stem><ext>", "<stem> (2)<ext>"... that doesn't exist
  for (let i = 1; i < 10000; i++) { const n = i === 1 ? stem + ext : `${stem} (${i})${ext}`; if (!(await exists(path.join(dir, n)))) return n; }
  throw E("io");
}

/* ---------- companion folder ---------- */
async function readStoreJson(dirPath) {
  const st = await lstatSafe(dirPath);
  if (!st || !st.isDirectory()) return null; // symlinked folders are never treated as stores
  try {
    const f = path.join(dirPath, "store.json"), s = await fsp.lstat(f);
    if (!s.isFile() || s.size > 4096) return null;
    const o = JSON.parse(await fsp.readFile(f, "utf8"));
    return isObj(o) && o.v === 1 && typeof o.vault === "string" && ID_RE.test(o.vault) && validName(o.owner) ? o : null;
  } catch { return null; }
}
const ownsStore = (st, sj) => !!sj && sj.vault === st.vaultId && sameName(sj.owner, st.name);
const storeJsonText = (id, owner) => JSON.stringify({ v: 1, vault: id, owner });
const readmeText = owner => `This folder belongs to ${owner}. It holds that vault's encrypted attachments and daily backups. Keep it next to the vault file and don't rename or change anything inside.\n`;
function preferStore(st, name) { st.sys.stores = [name, ...st.sys.stores.filter(n => n !== name)]; }
async function resolveOwn(st) { // -> {name, exists}
  for (const n of st.sys.stores) {
    const p = path.join(st.dir, n), sj = await readStoreJson(p);
    if (!sj || sj.vault !== st.vaultId) continue;
    if (sameName(sj.owner, st.name)) return { name: n, exists: true };
    if (!(await exists(path.join(st.dir, sj.owner)))) { // the vault was renamed: take the folder over
      try { await writeFileSafe(path.join(p, "store.json"), storeJsonText(st.vaultId, st.name)); return { name: n, exists: true, claimed: sj.owner }; }
      catch { /* can't update it (read-only): leave it as a read-only fallback */ }
    }
  }
  for (let i = 1; i < 10000; i++) {
    const n = storeNameFor(st.base, i), p = path.join(st.dir, n);
    if (!(await exists(p))) return { name: n, exists: false };
    if (ownsStore(st, await readStoreJson(p))) return { name: n, exists: true }; // ours, created in a session that never saved
  }
  throw E("io");
}
async function createStore(dirPath, id, owner) { // mkdir (exclusive) + store.json + README + subfolders
  await fsp.mkdir(dirPath);
  try {
    await writeFileSafe(path.join(dirPath, "store.json"), storeJsonText(id, owner));
    await writeFileSafe(path.join(dirPath, "README.txt"), readmeText(owner));
    await fsp.mkdir(path.join(dirPath, "attachments"));
    await fsp.mkdir(path.join(dirPath, "backups"));
  } catch (e) {
    await fsp.rm(dirPath, { recursive: true, force: true }).catch(() => {}); // we just created it: nothing else is inside
    throw e;
  }
}
async function ensureStore(st) { // own store path; created lazily, and never a folder that isn't ours
  for (let guard = 0; guard < 100; guard++) {
    const p = path.join(st.dir, st.ownStore), sj = await readStoreJson(p);
    if (ownsStore(st, sj)) {
      for (const sub of ["attachments", "backups"]) await fsp.mkdir(path.join(p, sub)).catch(e => { if (e.code !== "EEXIST") throw ioError(e); });
      preferStore(st, st.ownStore);
      return p;
    }
    if (!(await exists(p))) {
      try { await createStore(p, st.vaultId, st.name); preferStore(st, st.ownStore); return p; }
      catch (e) { if (e.code !== "EEXIST") throw ioError(e); }
      continue;
    }
    // the name is taken by something that isn't ours: pick the next free one
    let i = 2; while (await exists(path.join(st.dir, storeNameFor(st.base, i)))) i++;
    st.ownStore = storeNameFor(st.base, i);
  }
  throw E("io");
}
async function ownStoreOk(st) { // own store exists, is ours, and is a real folder
  const p = path.join(st.dir, st.ownStore);
  return ownsStore(st, await readStoreJson(p)) ? p : null;
}
async function regularFile(p) { const s = await lstatSafe(p); return !!s && s.isFile(); }
async function locate(st, id) { // [{store, file}] candidates: own store first, then other known stores in this folder
  const out = [];
  for (const n of [st.ownStore, ...st.sys.stores.filter(n => n !== st.ownStore)]) {
    const f = path.join(st.dir, n, "attachments", id + ".rpa");
    if (await regularFile(f)) out.push({ store: n, file: f });
  }
  return out;
}
async function inBackupsFolder(file) {
  const dir = path.dirname(file);
  return path.basename(dir).toLowerCase() === "backups" && regularFile(path.join(path.dirname(dir), "store.json"));
}

/* ---------- vault write (shared by save, changePassword, restore, gc) ---------- */
async function conflictCheck(st, force) {
  let head;
  try { head = await readHead(st.file); } catch (e) {
    // the file is gone but its folder is there: "missing-file" (a forced save writes it again), else "missing-drive"
    if (e.code === "ENOENT" && (await exists(st.dir))) { if (force) return; throw E("missing-file"); }
    throw ioError(e);
  }
  if (force) return;
  const h = headOf(head.text);
  if (!h || h.iv !== st.lastIv) throw E("conflict");
}
async function writeVault(st, data, { force = false, t, key = st.key, salt = st.salt, check = true } = {}) {
  live(st);
  if (!validData(data)) throw E("invalid");
  if (check) await conflictCheck(st, force);
  const dj = JSON.stringify(data);
  for (const id of refsOf(data)) delete st.sys.orphans[id]; // referenced again: every backup made from now on is protected
  st.sys.savedAt = t;
  const s = seal(st.vaultId, key, salt, `{"data":${dj},"sys":${JSON.stringify(st.sys)}}`);
  if (s.buf.length > LIMITS.vault) throw E("too-big");
  await writeFileSafe(st.file, s.buf);
  await fsp.utimes(st.file, new Date(t), new Date(t)).catch(() => {}); // mtime = save time (backup copies keep it)
  st.lastIv = s.iv;
  st.lastData = JSON.parse(dj);
  return s.buf;
}

/* ---------- open (3.6, 3.10) ---------- */
function newCtx(file, password, opts) {
  const name = path.basename(file);
  return { file, dir: path.dirname(file), name, base: baseOf(name), password, keys: new Map(), opts, t: tnow(opts) };
}
async function keyFor(ctx, salt, kdf = KDF3) {
  const k = kdf.N + ":" + salt.toString("base64");
  if (!ctx.keys.has(k)) ctx.keys.set(k, await derive(ctx.password, salt, kdf));
  return ctx.keys.get(k);
}
function dropKeys(ctx, keep) { for (const k of ctx.keys.values()) if (k !== keep) k.fill(0); ctx.keys.clear(); }
async function tryCandidate(ctx, file, id) { // a tmp/backup that opens with the password (and has this id)
  try {
    const buf = await readCapped(file, LIMITS.vault);
    const p = checkBox(JSON.parse(buf.toString("utf8")));
    if (!p || (id && p.id !== id)) return null;
    const key = await keyFor(ctx, p.salt);
    if (!chkOk(key, p)) return null;
    const payload = openPayload(key, p);
    return payload ? { p, key, payload, buf } : null;
  } catch { return null; }
}
async function recover(ctx, id) {
  const ents = await readdirSafe(ctx.dir), tmpRe = new RegExp("^" + escRe(ctx.name) + "\\.[0-9a-f]{8}\\.tmp$");
  const byTime = async list => (await Promise.all(list.map(async f => ({ f, s: await lstatSafe(f) })))).filter(x => x.s && x.s.isFile()).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
  for (const { f, s } of await byTime(ents.filter(d => d.isFile() && tmpRe.test(d.name)).map(d => path.join(ctx.dir, d.name)))) {
    const r = await tryCandidate(ctx, f, id);
    if (r) return { ...r, from: "tmp", at: s.mtimeMs };
  }
  const storeRe = new RegExp("^" + escRe(ctx.base) + " files(?: \\(\\d+\\))?$"), backups = [];
  for (const d of ents) {
    if (!d.isDirectory()) continue;
    const sj = await readStoreJson(path.join(ctx.dir, d.name));
    if (!sj || (id ? sj.vault !== id : !storeRe.test(d.name))) continue;
    const bdir = path.join(ctx.dir, d.name, "backups");
    for (const b of await readdirSafe(bdir)) if (b.isFile() && DAILY_RE.test(b.name)) backups.push(path.join(bdir, b.name));
  }
  for (const { f, s } of await byTime(backups)) {
    const r = await tryCandidate(ctx, f, id);
    if (r) return { ...r, from: "backup", at: s.mtimeMs };
  }
  return null;
}
async function open(file, password, opts = {}) {
  if (typeof file !== "string" || !file) throw E("io");
  if (typeof password !== "string") throw E("password");
  file = path.resolve(file);
  if (await inBackupsFolder(file)) throw E("backup");
  let head;
  try { head = await readHead(file); } catch (e) { throw E("io", e.code === "ENOENT" ? "The vault file couldn't be found." : undefined); }
  if (!head.st.isFile()) throw E("notvault");
  const ctx = newCtx(file, password, opts), h = headOf(head.text), kind = classify(h);
  try {
    if (kind === "old") return await openOld(ctx, head);
    if (kind === "share") throw E("notvault", "This is a shared card, not a vault. Unlock your vault, then use Import.");
    if (h && h.app === "RedactPad" && h.v > 3) throw E("newer");
    let opened = null, box = null;
    if (head.size <= LIMITS.vault) {
      const buf = await fsp.readFile(file);
      try { box = JSON.parse(buf.toString("utf8")); } catch { box = null; }
      const p = checkBox(box);
      if (p) {
        const key = await keyFor(ctx, p.salt);
        if (!chkOk(key, p)) throw E("password");
        const payload = openPayload(key, p);
        if (payload) opened = { p, key, payload, buf };
      }
    }
    let recovered = null;
    if (!opened) {
      const id = (isObj(box) && typeof box.id === "string" && ID_RE.test(box.id) ? box.id : null) || (h && h.id) || null;
      if (!id && !(h && h.app === "RedactPad") && !/^\s*\{\s*"v"\s*:\s*3\b/.test(head.text)) throw E("notvault");
      opened = await recover(ctx, id);
      if (!opened) throw E("damaged");
      recovered = { from: opened.from, at: opened.at, damagedMtime: head.mtimeMs };
    }
    return await finishOpen(ctx, opened, { recovered });
  } finally { dropKeys(ctx, ctx.keep); }
}
async function finishOpen(ctx, opened, { recovered, upgraded } = {}) {
  const { p, key, payload } = opened;
  ctx.keep = key;
  const st = { file: ctx.file, dir: ctx.dir, name: ctx.name, base: ctx.base, key, salt: p.salt, vaultId: p.id, sys: payload.sys, ownStore: "",
    lastIv: p.ivB64, lastData: payload.data, adoptFailed: false, lastBackupDay: "", wiped: false };
  const own = await resolveOwn(st);
  st.ownStore = own.name;
  preferStore(st, own.name);
  const out = { state: st, data: payload.data, storeName: st.ownStore, missing: [] };
  if (recovered) { // keep the damaged file, then put the recovered bytes in place
    try {
      const sp = await ensureStore(st), bdir = path.join(sp, "backups");
      const dn = await freeFile(bdir, `${st.base} damaged ${ymd(ctx.t)} ${hhmm(ctx.t)}`, ".enc"), dp = path.join(bdir, dn);
      await writeFileSafe(dp, await fsp.readFile(ctx.file));
      await fsp.utimes(dp, new Date(recovered.damagedMtime), new Date(recovered.damagedMtime)).catch(() => {});
      await writeFileSafe(ctx.file, opened.buf);
    } catch (e) { throw E("io", "This vault file is damaged. A backup was found, but RedactPad couldn't write to this folder."); }
    out.recovered = { from: recovered.from, at: recovered.at };
  }
  if (upgraded) out.upgraded = upgraded;
  // which referenced files are where
  const refs = refsOf(payload.data), adopt = [];
  for (const id of refs) {
    const k = keyB64(st.sys.keys[id]), where = k ? await locate(st, id) : [];
    if (!where.length) out.missing.push(id);
    else if (where[0].store !== st.ownStore) adopt.push({ id, k, where });
    // our copy is damaged (e.g. cut short by a crash) while another folder still has one: copy that over it
    else if (where.length > 1 && !(await rpaFileOk(where[0].file, id, k))) adopt.push({ id, k, where: where.slice(1), replace: true });
  }
  if (adopt.length) out.adopted = await adoptFiles(st, adopt, ctx.opts.onProgress);
  out.storeName = st.ownStore;
  if (out.adopted && out.adopted.copied) { try { await writeVault(st, payload.data, { t: ctx.t }); } catch { /* the next save records it */ } }
  await cleanupAfterOpen(st, ctx.t);
  return out;
}
async function rpaFileOk(file, id, key) { // the file decrypts with its key
  try { const out = rpaOpen(await readCapped(file, LIMITS.rpa), id, key); if (out) out.fill(0); return !!out; } catch { return false; }
}
async function adoptFiles(st, list, onProgress) { // copy (never move) into the own store, verifying each file decrypts
  let copied = 0, failed = 0, from = "", sp = null;
  try { sp = await ensureStore(st); } catch { /* read-only or full: keep reading from the other store */ }
  progress(onProgress, "adopt", 0, list.length);
  for (const [i, a] of list.entries()) {
    let ok = false;
    if (sp) for (const w of a.where) {
      try {
        const buf = await readCapped(w.file, LIMITS.rpa);
        if (!rpaOpen(buf, a.id, a.k)) continue;
        const dst = path.join(sp, "attachments", a.id + ".rpa");
        if (a.replace) await writeFileSafe(dst, buf);
        else {
          try { await writeNew(dst, buf); }
          catch (e) { if (e.code !== "EEXIST" || !(await rpaFileOk(dst, a.id, a.k))) throw e; }
        }
        ok = true; from = from || w.store; break;
      } catch { /* try the next copy */ }
    }
    if (ok) copied++; else { failed++; from = from || a.where[0].store; }
    progress(onProgress, "adopt", i + 1, list.length);
  }
  st.adoptFailed = failed > 0;
  return { copied, failed, from };
}
async function cleanupAfterOpen(st, t) {
  const tmpRe = new RegExp("^" + escRe(st.name) + "\\.[0-9a-f]{8}\\.tmp$");
  for (const d of await readdirSafe(st.dir)) {
    if (!d.isFile() || !tmpRe.test(d.name)) continue;
    const f = path.join(st.dir, d.name), s = await lstatSafe(f);
    if (s && t - s.mtimeMs > DAY) await fsp.unlink(f).catch(() => {});
  }
  const sp = await ownStoreOk(st);
  if (!sp) return;
  // Pre-2.0, 1.x and before-restore copies are kept 30 days. A clock that is (or was) wrong must not delete one early,
  // so they age from the LATEST of: when an unlock first saw the file (sys.seen, reset when later than now), and the
  // time the copy was made by its own account (name / upgradedAt). The next save persists sys.seen.
  const bdir = path.join(sp, "backups"), seen = st.sys.seen || (st.sys.seen = {}), present = new Set();
  for (const d of await readdirSafe(bdir)) {
    if (!d.isFile()) continue;
    const f = path.join(bdir, d.name), s = await lstatSafe(f);
    if (!s) continue;
    if (TMP_RE.test(d.name)) { if (t - s.mtimeMs > DAY) await fsp.unlink(f).catch(() => {}); continue; }
    const pre = PRE2_RE.test(d.name), m = !pre && RESTORE_RE.exec(d.name);
    if (!pre && !(m && (await headId(f)) === st.vaultId)) continue;
    present.add(d.name);
    if (!Number.isFinite(seen[d.name]) || seen[d.name] > t) seen[d.name] = t;
    const own = pre ? (Number.isFinite(st.sys.upgradedAt) ? st.sys.upgradedAt : Infinity) : new Date(+m[2], +m[3] - 1, +m[4], +m[5], +m[6]).getTime();
    if (t - Math.max(seen[d.name], own) > SAFETY_MS) { try { await fsp.unlink(f); present.delete(d.name); } catch { /* try again next time */ } }
  }
  for (const n of Object.keys(seen)) if (!present.has(n)) delete seen[n];
}
async function headId(f) { try { const h = headOf((await readHead(f)).text); return h && h.app === "RedactPad" && h.v === 3 ? h.id : null; } catch { return null; } }

/* ---------- migration (3.6) ---------- */
function inlineAtts(data) { // [{list, index, att}] for every inline attachment anywhere
  const out = [], stack = [data];
  while (stack.length) {
    const v = stack.pop();
    if (!v || typeof v !== "object") continue;
    if (Array.isArray(v)) { for (const x of v) stack.push(x); continue; }
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (k === "attachments" && Array.isArray(x)) x.forEach((a, i) => { if (isObj(a) && typeof a.data === "string") out.push({ list: x, index: i, att: a }); });
      if (x && typeof x === "object") stack.push(x);
    }
  }
  return out;
}
async function openOld(ctx, head) {
  if (head.size > LIMITS.old) throw E("damaged", "This vault file is too large to open.");
  const buf = await fsp.readFile(ctx.file);
  let box; try { box = JSON.parse(buf.toString("utf8")); } catch { throw E("damaged"); }
  if (!isObj(box)) throw E("damaged");
  const kdf = !("kdf" in box) ? KDF1 : kdfEq3(box.kdf) ? KDF3 : null;
  if (!kdf) throw E("newer");
  const salt = b64(box.salt), iv = b64(box.iv, 12), tag = b64(box.tag, 16), ct = b64(box.data);
  if (!salt || salt.length < 8 || !iv || !tag || !ct) throw E("damaged");
  const key = await keyFor(ctx, salt, kdf), raw = dec(key, iv, ct, tag, null);
  if (!raw) throw E("password");
  let data; try { data = JSON.parse(raw.toString("utf8")); } catch { throw E("damaged"); }
  if (Array.isArray(data)) data = { boards: data };
  if (!isObj(data)) data = {};
  if (!Array.isArray(data.boards)) data.boards = [];
  const from = box.kdf ? 2 : 1, atts = inlineAtts(data);
  if (!ctx.opts.upgrade) {
    let bytes = 0;
    for (const a of atts) bytes += Buffer.byteLength(a.att.data, "base64");
    return { needsUpgrade: { from, attachments: atts.length, bytes } };
  }
  return upgrade(ctx, buf, data, from, atts, head);
}
async function freeBytes(dir) {
  try { const s = await (hooks.statfs || fsp.statfs)(dir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; }
}
const upgradeError = e => {
  const c = ioError(e).code;
  if (c === "disk-full") return E("space");
  if (c === "read-only" || c === "locked-file") return E("readonly");
  return e instanceof VaultError ? e : E("io");
};
async function upgrade(ctx, buf, data, from, atts, head) {
  const t = ctx.t, step = n => { if (hooks.afterUpgradeStep) hooks.afterUpgradeStep(n); };
  // (0) preflight
  const need = Math.ceil(1.8 * head.size + 10 * MB);
  if ((await freeBytes(ctx.dir)) < need) throw E("space", `Upgrading this vault needs about ${Math.ceil(need / MB)} MB of free space on this drive.`);
  // (1) vault id + companion folder (reuse the folder of an interrupted upgrade of these exact bytes)
  const hash = sha256(buf);
  let vaultId = null, storeName = null, firstFree = null, backupName = null;
  for (let i = 1; i < 10000 && !vaultId; i++) {
    const n = storeNameFor(ctx.base, i), p = path.join(ctx.dir, n);
    if (!(await exists(p))) { firstFree = n; break; }
    const sj = await readStoreJson(p);
    if (!sj || !sameName(sj.owner, ctx.name)) continue;
    for (const d of await readdirSafe(path.join(p, "backups"))) {
      if (!d.isFile() || !/ before 2\.0(?: \(\d+\))?\.enc$/.test(d.name)) continue;
      try { if (sha256(await fsp.readFile(path.join(p, "backups", d.name))) === hash) { vaultId = sj.vault; storeName = n; backupName = d.name; break; } } catch { /* next */ }
    }
  }
  if (!vaultId) { vaultId = randHex(16); storeName = firstFree; }
  const sp = path.join(ctx.dir, storeName), bdir = path.join(sp, "backups");
  try {
    if (!(await exists(sp))) await createStore(sp, vaultId, ctx.name);
    for (const sub of ["attachments", "backups"]) await fsp.mkdir(path.join(sp, sub)).catch(e => { if (e.code !== "EEXIST") throw e; });
  } catch (e) { throw upgradeError(e); }
  step(1);
  // (2) verified copy of the original bytes; move the 1.x safety copy next to it
  try {
    if (!backupName) {
      for (let i = 1; i < 10000; i++) {
        const n = i === 1 ? `${ctx.base} before 2.0.enc` : `${ctx.base} before 2.0 (${i}).enc`, f = path.join(bdir, n);
        if (!(await exists(f))) { await writeFileSafe(f, buf); backupName = n; break; }
        if (sha256(await fsp.readFile(f)) === hash) { backupName = n; break; }
      }
      if (!backupName || sha256(await fsp.readFile(path.join(bdir, backupName))) !== hash) throw E("io", "Could not make a verified copy of the vault before upgrading.");
    }
  } catch (e) { throw upgradeError(e); }
  const seen = { [backupName]: t }; // the safety copies age from now (3.6)
  try {
    const bak = ctx.file + ".bak";
    if (await regularFile(bak)) {
      const dn = await freeFile(bdir, `${ctx.base} 1.x safety copy`, ".enc"), dst = path.join(bdir, dn);
      try { await fsp.rename(bak, dst); }
      catch { const b = await fsp.readFile(bak); await writeNew(dst, b); if (sha256(await fsp.readFile(dst)) === sha256(b)) await fsp.unlink(bak); }
      seen[dn] = t;
    }
  } catch { /* the safety copy stays where it was */ }
  step(2);
  // (3) inline attachments -> .rpa files with new ids and keys
  const keys = {};
  progress(ctx.opts.onProgress, "upgrade", 0, atts.length);
  try {
    for (const [i, a] of atts.entries()) {
      const bytes = Buffer.from(a.att.data, "base64"), id = randHex(16), k = crypto.randomBytes(32);
      await writeNew(path.join(sp, "attachments", id + ".rpa"), rpaSeal(id, k, bytes));
      keys[id] = k.toString("base64");
      a.list[a.index] = { id, name: cleanName(a.att.name), size: bytes.length, mime: normMime(a.att.mime) };
      progress(ctx.opts.onProgress, "upgrade", i + 1, atts.length);
    }
  } catch (e) { throw upgradeError(e); }
  step(3);
  // (4) new salt, v3 file through the write protocol (the only step that commits)
  const salt = crypto.randomBytes(16), key = await keyFor(ctx, salt, KDF3);
  const sys = { vaultId, keys, stores: [storeName], orphans: {}, seen, created: t, savedAt: t, upgradedAt: t };
  const s = seal(vaultId, key, salt, JSON.stringify({ data, sys }));
  if (s.buf.length > LIMITS.vault) throw E("io", "This vault is too large to upgrade (over 64 MB without its attachments).");
  try { await writeFileSafe(ctx.file, s.buf); } catch (e) { throw upgradeError(e); }
  step(4);
  const p = { id: vaultId, salt, ivB64: s.iv };
  return finishOpen(ctx, { p, key, payload: { data, sys }, buf: s.buf }, { upgraded: { from, backup: backupName } });
}

/* ---------- create / save / password ---------- */
async function create(file, password, data, opts = {}) {
  if (typeof file !== "string" || !file || typeof password !== "string" || !password) throw E("invalid", "Choose a file and a password.");
  if (!validData(data)) throw E("invalid");
  file = path.resolve(file);
  if (await inBackupsFolder(file)) throw E("backup", "Choose a folder outside the vault's backups folder.");
  if (await exists(file)) throw E("exists");
  if (!(await exists(path.dirname(file)))) throw E("missing-drive");
  const t = tnow(opts), name = path.basename(file), salt = crypto.randomBytes(16), vaultId = randHex(16);
  const key = await derive(password, salt, KDF3);
  const st = { file, dir: path.dirname(file), name, base: baseOf(name), key, salt, vaultId, ownStore: "", lastIv: "", lastData: null, adoptFailed: false, lastBackupDay: "", wiped: false,
    sys: { vaultId, keys: {}, stores: [], orphans: {}, created: t, savedAt: t } };
  st.ownStore = (await resolveOwn(st)).name;
  preferStore(st, st.ownStore);
  try { await writeVault(st, data, { t, check: false }); } catch (e) { key.fill(0); throw e; }
  return { state: st, storeName: st.ownStore };
}
async function save(state, data, opts = {}) {
  const t = tnow(opts), buf = await writeVault(state, data, { force: !!opts.force, t });
  const out = { at: t }, day = ymd(t);
  if (state.lastBackupDay !== day) {
    try { const name = await dailyBackup(state, buf, t); state.lastBackupDay = day; if (name) out.backup = name; }
    catch (e) { out.backupError = "Today's backup could not be written: " + ioError(e).message; }
  }
  return out;
}
async function dailyBackup(st, buf, t) {
  const bdir = path.join(await ensureStore(st), "backups"), name = `${st.base} ${ymd(t)}.enc`, f = path.join(bdir, name);
  if (await exists(f)) return null; // today's backup exists (ours, or a foreign file we never overwrite)
  await writeFileSafe(f, buf);
  await fsp.utimes(f, new Date(t), new Date(t)).catch(() => {});
  const mine = [];
  for (const d of await readdirSafe(bdir)) {
    const m = d.isFile() && DAILY_RE.exec(d.name);
    if (!m) continue;
    const p = path.join(bdir, d.name);
    if ((await headId(p)) !== st.vaultId) continue;
    if (d.name === name) continue; // the file just written is always kept, whatever the clock says
    const s = await lstatSafe(p);
    mine.push({ p, date: m[2], mt: s ? s.mtimeMs : 0 });
  }
  // newest first by save time (mtime = the save's time), not by the date in the name: a backup made while the clock was
  // wrong is pruned by when it was made relative to the others, never the moment it is written
  mine.sort((a, b) => b.mt - a.mt || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const x of mine.slice(6)) await fsp.unlink(x.p).catch(() => {});
  return name;
}
async function changePassword(state, oldPw, newPw, data, opts = {}) {
  live(state);
  if (typeof newPw !== "string" || !newPw) throw E("invalid", "Choose a new password.");
  const k = await derive(typeof oldPw === "string" ? oldPw : "", state.salt, KDF3);
  const same = crypto.timingSafeEqual(k, state.key);
  k.fill(0);
  if (!same) throw E("password", "Current password is incorrect.");
  const salt = crypto.randomBytes(16), key = await derive(newPw, salt, KDF3), t = tnow(opts);
  try { await writeVault(state, data, { key, salt, t, force: !!opts.force }); } catch (e) { key.fill(0); throw e; }
  state.key.fill(0);
  state.key = key; state.salt = salt;
  return { at: t };
}

/* ---------- attachments ---------- */
async function storeAttachment(state, name, mime, bytes) {
  live(state);
  let buf;
  if (Buffer.isBuffer(bytes)) buf = bytes;
  else if (bytes instanceof Uint8Array) buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  else throw E("invalid", "This file could not be read.");
  if (buf.length > LIMITS.att) throw E("too-large");
  const sp = await ensureStore(state), id = randHex(16), key = crypto.randomBytes(32);
  try { await writeNew(path.join(sp, "attachments", id + ".rpa"), rpaSeal(id, key, buf)); } catch (e) { throw ioError(e); }
  state.sys.keys[id] = key.toString("base64");
  return { id, name: cleanName(name), size: buf.length, mime: normMime(mime) };
}
async function readAttachment(state, id) {
  live(state);
  if (typeof id !== "string" || !ID_RE.test(id)) throw E("missing"); // validated before any fs access
  const key = keyB64(state.sys.keys[id]);
  if (!key) throw E("missing");
  for (const w of await locate(state, id)) {
    try { const out = rpaOpen(await readCapped(w.file, LIMITS.rpa), id, key); if (out) return out; } catch { /* next */ }
  }
  throw E("missing");
}

/* ---------- GC (3.5) ---------- */
async function gc(state, opts = {}) {
  live(state);
  const t = tnow(opts), skip = reason => ({ deleted: [], skipped: reason });
  if (!state.lastData) return skip("nodata");
  const sp = await ownStoreOk(state);
  if (!sp) return skip("store");
  const adir = path.join(sp, "attachments"), as = await lstatSafe(adir);
  if (!as || !as.isDirectory()) return skip("store");
  if (state.adoptFailed) return skip("adopt");
  // the file on disk must be the one we last read or wrote
  try { const h = headOf((await readHead(state.file)).text); if (!h || h.id !== state.vaultId || h.iv !== state.lastIv) return skip("conflict"); }
  catch { return skip("conflict"); }
  const refs = refsOf(state.lastData);
  for (const id of refs) if (!keyB64(state.sys.keys[id]) || !(await regularFile(path.join(adir, id + ".rpa")))) return skip("missing");
  // every other file in this folder with this vault id (copies, conflicted copies, our tmp files) keeps what it references
  let siblings = 0;
  for (const d of await readdirSafe(state.dir)) {
    checkpoint(opts);
    if (!d.isFile() || sameName(d.name, state.name)) continue;
    const f = path.join(state.dir, d.name);
    let h; try { h = headOf((await readHead(f)).text); } catch { continue; }
    if (!h || h.app !== "RedactPad" || h.id !== state.vaultId) continue;
    if (++siblings > 50) return skip("siblings");
    let other = null;
    try {
      const p = checkBox(JSON.parse((await readCapped(f, LIMITS.vault)).toString("utf8")));
      if (p && p.salt.equals(state.salt)) other = openPayload(state.key, p);
    } catch { other = null; }
    if (!other) return skip("sibling"); // a copy we can't read: we can't know what it needs
    for (const id of refsOf(other.data)) refs.add(id);
  }
  // Kept backups of this vault, each with every time we can see for it (mtime, birth time, payload savedAt when we can
  // read it). Clocks can be wrong, so an orphan is marked no earlier than the NEWEST of those times (every backup that
  // exists when it is marked, and may still reference it, is then no later than its mark), and deleted only once the
  // OLDEST time of every kept backup is after the mark: none of the backups that existed when it was marked is left.
  let oldest = Infinity, newest = -Infinity;
  for (const d of await readdirSafe(path.join(sp, "backups"))) {
    checkpoint(opts);
    if (!d.isFile() || TMP_RE.test(d.name)) continue;
    const f = path.join(sp, "backups", d.name);
    if ((await headId(f)) !== state.vaultId) continue;
    const s = await lstatSafe(f);
    if (!s) continue;
    const times = fileTimes(s);
    try {
      const p = checkBox(JSON.parse((await readCapped(f, LIMITS.vault)).toString("utf8"))), pl = p && p.salt.equals(state.salt) ? openPayload(state.key, p) : null;
      if (pl && Number.isFinite(pl.sys.savedAt)) times.push(pl.sys.savedAt);
    } catch { /* keep the file times */ }
    oldest = Math.min(oldest, ...times); newest = Math.max(newest, ...times);
  }
  checkpoint(opts); // last safe point: from here on GC finishes (unlinks + one vault write)
  const files = new Set(), orphans = state.sys.orphans, deleted = [];
  let changed = false;
  for (const d of await readdirSafe(adir)) {
    if (!d.isFile()) continue;
    const m = /^([0-9a-f]{32})\.rpa$/.exec(d.name);
    if (m) { files.add(m[1]); continue; }
    if (TMP_RE.test(d.name)) { const f = path.join(adir, d.name), s = await lstatSafe(f); if (s && t - s.mtimeMs > DAY) await fsp.unlink(f).catch(() => {}); }
  }
  for (const id of Object.keys(orphans)) if (refs.has(id) || !files.has(id)) { delete orphans[id]; changed = true; }
  const mark = Math.max(t, newest);
  for (const id of files) {
    if (refs.has(id)) continue;
    // new orphan, or a mark later than now (the clock went back, or a backup is dated in the future): (re)mark it
    if (!Number.isFinite(orphans[id]) || orphans[id] > t) { if (orphans[id] !== mark) { orphans[id] = mark; changed = true; } continue; }
    if (t - orphans[id] > ORPHAN_MS && orphans[id] < oldest) {
      try { await fsp.unlink(path.join(adir, id + ".rpa")); } catch { continue; }
      delete orphans[id]; delete state.sys.keys[id]; deleted.push(id); changed = true;
    }
  }
  if (changed) await writeVault(state, state.lastData, { t });
  return { deleted };
}

/* ---------- backups (3.7) ---------- */
async function listBackups(state) {
  live(state);
  const sp = await ownStoreOk(state);
  if (!sp) return [];
  const bdir = path.join(sp, "backups"), out = [];
  for (const d of await readdirSafe(bdir)) {
    if (!d.isFile()) continue;
    const dm = DAILY_RE.exec(d.name), rm = !dm && RESTORE_RE.exec(d.name);
    if (!dm && !rm) continue;
    const f = path.join(bdir, d.name);
    if ((await headId(f)) !== state.vaultId) continue;
    const s = await lstatSafe(f);
    if (s) out.push({ name: d.name, kind: dm ? "daily" : "before-restore", date: dm ? dm[2] : `${rm[2]}-${rm[3]}-${rm[4]}`, savedAt: s.mtimeMs, size: s.size });
  }
  return out.sort((a, b) => b.savedAt - a.savedAt || (a.name < b.name ? 1 : -1));
}
async function restoreBackup(state, name, password, opts = {}) {
  live(state);
  const t = tnow(opts);
  if (!validName(name) || !(DAILY_RE.test(name) || RESTORE_RE.test(name))) throw E("io", "This backup couldn't be found.");
  const sp = await ownStoreOk(state);
  if (!sp) throw E("io", "This backup couldn't be found.");
  const f = path.join(sp, "backups", name);
  let p;
  try { p = checkBox(JSON.parse((await readCapped(f, LIMITS.vault)).toString("utf8"))); }
  catch (e) { if (e.code === "newer") throw e; if (e.code === "ENOENT") throw E("io", "This backup couldn't be found."); p = null; }
  if (!p) throw E("damaged", "This backup file is damaged.");
  if (p.id !== state.vaultId) throw E("mismatch", "This backup belongs to a different vault.");
  let key = state.key, temp = null;
  if (!p.salt.equals(state.salt)) {
    if (typeof password !== "string" || !password) return { needsPassword: true };
    key = temp = await derive(password, p.salt, KDF3);
  }
  try {
    if (!chkOk(key, p)) throw E("password", "Could not unlock this backup. Check the password and try again.");
    const payload = openPayload(key, p);
    if (!payload || !validData(payload.data)) throw E("damaged", "This backup file is damaged.");
    progress(opts.onProgress, "restore", 0, 1);
    await conflictCheck(state, !!opts.force);
    const cur = await fsp.readFile(state.file), cs = await fsp.stat(state.file);
    const bn = await freeFile(path.join(sp, "backups"), `${state.base} ${ymd(t)} ${hhmm(t)} before restore`, ".enc"), bp = path.join(sp, "backups", bn);
    await writeFileSafe(bp, cur);
    await fsp.utimes(bp, cs.mtime, cs.mtime).catch(() => {}); // "creation time" for GC = when these bytes were saved
    for (const [id, k] of Object.entries(payload.sys.keys)) if (!state.sys.keys[id]) state.sys.keys[id] = k;
    for (const n of payload.sys.stores) if (!state.sys.stores.includes(n)) state.sys.stores.push(n);
    await writeVault(state, payload.data, { t, check: false });
    progress(opts.onProgress, "restore", 1, 1);
    const missing = [];
    for (const id of refsOf(payload.data)) if (!keyB64(state.sys.keys[id]) || !(await locate(state, id)).length) missing.push(id);
    return { data: payload.data, missing, before: bn };
  } finally { if (temp) temp.fill(0); }
}

/* ---------- export folder (3.8) ---------- */
async function exportBackup(state, destDir, opts = {}) {
  live(state);
  if (!state.lastData) throw E("invalid", "Save the vault before exporting it.");
  const t = tnow(opts), dest = path.resolve(String(destDir || ""));
  const ds = await lstatSafe(dest);
  if (!ds || !ds.isDirectory()) throw E("missing-drive", "The destination folder isn't available.");
  let folder = null;
  for (let i = 1; i < 10000 && !folder; i++) {
    const p = path.join(dest, i === 1 ? `RedactPad backup ${ymd(t)}` : `RedactPad backup ${ymd(t)} (${i})`);
    try { await fsp.mkdir(p); folder = p; } catch (e) { if (e.code !== "EEXIST") throw ioError(e); }
  }
  if (!folder) throw E("io");
  try {
    const refs = [...refsOf(state.lastData)], found = [];
    for (const id of refs) { const w = await locate(state, id); if (w.length) found.push({ id, where: w }); }
    const keys = {};
    for (const id of refs) if (state.sys.keys[id]) keys[id] = state.sys.keys[id];
    const sys = { ...state.sys, keys, stores: [state.ownStore], orphans: {}, seen: {}, savedAt: t };
    const s = seal(state.vaultId, state.key, state.salt, JSON.stringify({ data: state.lastData, sys }));
    await writeFileSafe(path.join(folder, state.name), s.buf);
    if (refs.length) {
      const sp = path.join(folder, state.ownStore);
      await createStore(sp, state.vaultId, state.name);
      progress(opts.onProgress, "export", 0, found.length);
      for (const [i, x] of found.entries()) {
        checkpoint(opts); // a lock stops the export here; the half-made folder is removed below
        const key = keyB64(state.sys.keys[x.id]);
        for (const w of x.where) { // the first copy that decrypts (never a damaged one)
          let buf; try { buf = await readCapped(w.file, LIMITS.rpa); } catch { continue; }
          const plain = rpaOpen(buf, x.id, key);
          if (!plain) continue;
          plain.fill(0);
          await writeNew(path.join(sp, "attachments", x.id + ".rpa"), buf);
          break;
        }
        progress(opts.onProgress, "export", i + 1, found.length);
      }
    }
    return folder;
  } catch (e) {
    await fsp.rm(folder, { recursive: true, force: true }).catch(() => {}); // we created it moments ago
    throw ioError(e);
  }
}

/* ---------- relocate / inspect / wipe ---------- */
async function relocate(state, file) {
  live(state);
  if (typeof file !== "string" || !file) throw E("mismatch");
  file = path.resolve(file);
  if (await inBackupsFolder(file)) throw E("backup");
  const info = await inspect(file);
  if (info.kind !== "vault" || info.id !== state.vaultId) throw E("mismatch");
  const name = path.basename(file);
  Object.assign(state, { file, dir: path.dirname(file), name, base: baseOf(name) });
  state.ownStore = (await resolveOwn(state)).name;
  preferStore(state, state.ownStore);
  return { storeName: state.ownStore };
}
async function inspect(file) {
  const none = { kind: "unknown", v: 0, size: 0, mtime: 0 };
  try {
    const s = await fsp.stat(file);
    if (!s.isFile()) return { ...none, size: 0, mtime: s.mtimeMs };
    const h = headOf((await readHead(file)).text), kind = classify(h);
    const out = { kind, v: kind === "old" ? (h.kdf ? 2 : 1) : (h && h.v) || 0, size: s.size, mtime: s.mtimeMs };
    if (kind === "vault" && h.id) out.id = h.id;
    return out;
  } catch { return none; }
}
function wipe(state) {
  if (!state) return;
  try { if (state.key) state.key.fill(0); } catch { /* ignore */ }
  Object.assign(state, { key: null, salt: null, sys: null, lastData: null, wiped: true });
}

/* ---------- share files (3.9) ---------- */
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const TEMPLATES = ["login", "card", "wifi", "id", "license"];
const FIELD_TYPES = ["text", "secret", "password", "url", "email", "date", "month", "number", "totp", "section"];
const sstr = (v, max) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").slice(0, max);
function validDue(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number), x = new Date(y, m - 1, d);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d;
}
function shareTags(list) {
  const seen = new Set(), out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (typeof raw !== "string") continue;
    const t = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/,/g, "").replace(/^[\s#]+/, "").trim().replace(/\s+/g, "-").slice(0, 32);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase()); out.push(t);
    if (out.length >= 20) break;
  }
  return out;
}
function shareCard(c) { // known keys only, normalize's types and limits; attachments handled by the caller
  c = isObj(c) ? c : {};
  return {
    title: sstr(c.title, 10000), body: sstr(c.body, 5000000), color: HEX_COLOR.test(c.color) ? c.color : "#6652b5",
    template: TEMPLATES.includes(c.template) ? c.template : "",
    fields: (Array.isArray(c.fields) ? c.fields : []).filter(isObj).slice(0, 200).map(f => ({
      key: typeof f.key === "string" && /^[a-z]{1,20}$/.test(f.key) ? f.key : "", label: sstr(f.label, 64), value: sstr(f.value, 10000),
      type: FIELD_TYPES.includes(f.type) ? f.type : "text" })),
    tags: shareTags(c.tags), due: validDue(c.due) ? c.due : ""
  };
}
async function writeShare(file, card, password, opts = {}) {
  if (typeof password !== "string" || password.length < 10) throw E("share-weak");
  const list = Array.isArray(card && card.attachments) ? card.attachments : [];
  if (list.length > LIMITS.shareCount) throw E("share-too-big", "This card has too many attachments to share (more than 50). Turn off Include attachments.");
  let total = 0;
  const atts = list.map(a => {
    const d = Buffer.isBuffer(a && a.data) ? a.data : a && a.data instanceof Uint8Array ? Buffer.from(a.data) : null;
    if (!d) throw E("invalid", "An attachment could not be read.");
    if (d.length > LIMITS.att) throw E("share-too-big");
    total += d.length;
    return { name: cleanName(a.name), mime: normMime(a.mime), size: d.length, data: d.toString("base64") };
  });
  if (total > LIMITS.shareTotal) throw E("share-too-big");
  const payload = JSON.stringify({ card: { ...shareCard(card), attachments: atts }, app: "RedactPad 2.0", at: tnow(opts) });
  const salt = crypto.randomBytes(16), key = await derive(password, salt, KDF3);
  const r = enc(key, Buffer.from(payload, "utf8"), "rp:share:v1");
  key.fill(0);
  const text = JSON.stringify({ v: 1, app: "RedactPad", type: "card", kdf: { N: 65536, r: 8, p: 1 }, salt: salt.toString("base64"), iv: r.iv.toString("base64"), tag: r.tag.toString("base64"), data: r.ct.toString("base64") });
  if (text.length > LIMITS.share) throw E("share-too-big");
  await writeFileSafe(path.resolve(file), Buffer.from(text, "utf8"));
  return path.resolve(file);
}
async function readShare(file, password) {
  let box;
  try {
    const s = await fsp.stat(file);
    if (!s.isFile()) throw E("share");
    if (s.size > LIMITS.share) throw E("share", "This share file is too large to open.");
    box = JSON.parse(await fsp.readFile(file, "utf8"));
  } catch (e) { throw e instanceof VaultError ? e : E("share"); }
  if (!isObj(box) || box.app !== "RedactPad" || box.type !== "card") throw E("share");
  if (typeof box.v === "number" && box.v > 1) throw E("newer");
  if (box.v !== 1) throw E("share");
  if (!kdfEq3(box.kdf)) throw E("newer");
  const salt = b64(box.salt, 16), iv = b64(box.iv, 12), tag = b64(box.tag, 16), ct = b64(box.data);
  if (!salt || !iv || !tag || !ct || typeof password !== "string") throw E("share");
  const key = await derive(password, salt, KDF3), raw = dec(key, iv, ct, tag, "rp:share:v1");
  key.fill(0);
  if (!raw) throw E("share");
  let o; try { o = JSON.parse(raw.toString("utf8")); } catch { throw E("share"); }
  if (!isObj(o) || !isObj(o.card)) throw E("share");
  const list = (Array.isArray(o.card.attachments) ? o.card.attachments : []).filter(isObj);
  if (list.length > LIMITS.shareCount) throw E("share", "This share file has too many attachments.");
  let total = 0;
  const attachments = list.map(a => {
    const data = typeof a.data === "string" ? b64(a.data) : null;
    if (!data) throw E("share", "This share file is damaged.");
    if (data.length > LIMITS.att || (total += data.length) > LIMITS.shareTotal) throw E("share", "This share file's attachments are too large.");
    return { name: cleanName(a.name), mime: normMime(a.mime), size: data.length, data };
  });
  return { ...shareCard(o.card), attachments };
}

// Every exported async function rejects only with VaultError (unexpected errors become "io" or the mapped fs code).
const guard = (fn, map = ioError) => async (...args) => { try { return await fn(...args); } catch (e) { throw e instanceof VaultError ? e : map(e); } };
const asIo = () => E("io");
module.exports = {
  open: guard(open, asIo), create: guard(create), save: guard(save), changePassword: guard(changePassword),
  storeAttachment: guard(storeAttachment), readAttachment: guard(readAttachment, () => E("missing")), gc: guard(gc),
  listBackups: guard(listBackups), restoreBackup: guard(restoreBackup), exportBackup: guard(exportBackup), relocate: guard(relocate),
  inspect, writeShare: guard(writeShare), readShare: guard(readShare, () => E("share")), wipe, writeFileSafe: guard(writeFileSafe),
  refsOf, normMime, cleanName, safeExternalUrl, VaultError, MESSAGES: MSG, LIMITS, KDF: KDF3, _testHooks: hooks
};
