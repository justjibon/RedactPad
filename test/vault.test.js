"use strict";
// Unit tests for src/vault.js (spec 3.11). node:test, no dependencies, fake clock via `now`.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const V = require("../src/vault.js");
const H = require("./vault-helpers.js");

const DAY = 864e5;
const T0 = new Date(2026, 0, 10, 12, 0).getTime(); // local noon; stays before the real clock so file birth times never matter
const PW = "correct horse battery";
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rp-vault-test-"));
let n = 0;
const newDir = () => { const d = path.join(tmpRoot, String(++n)); fs.mkdirSync(d); return d; };
test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
const hooks = V._testHooks;
// The fake clock (T0) runs months before the real one, so real birth times would always look "newest". Tests emulate a
// file system without birth times (like many network and FAT drives) unless they set hooks.birthtime themselves.
const noBirth = () => 0;
const clearHooks = () => { for (const k of Object.keys(hooks)) delete hooks[k]; hooks.birthtime = noBirth; };
clearHooks();
const rejectsCode = async (p, code) => { await assert.rejects(p, e => { assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`); assert.ok(e instanceof V.VaultError); return true; }); };
const bytes = n => crypto.randomBytes(n);
const sample = (atts = []) => ({ boards: [{ id: "b1", name: "Board", cards: [{ id: "c1", title: "Card", body: "secret body", attachments: atts }] }], settings: { theme: "system" }, trash: [], drafts: {}, extra: { keep: 1 } });
const ls = d => (fs.existsSync(d) ? fs.readdirSync(d).sort() : []);
const storeFiles = (dir, store) => ls(path.join(dir, store, "attachments"));
async function makeVault(dir, name = "A.enc", attCount = 2, t = T0) {
  const file = path.join(dir, name);
  const { state } = await V.create(file, PW, sample(), { now: t });
  const atts = [], raw = {};
  for (let i = 0; i < attCount; i++) { const b = bytes(1000 + i); const a = await V.storeAttachment(state, `f${i}.bin`, "application/octet-stream", b); atts.push(a); raw[a.id] = b; }
  const data = sample(atts);
  return { file, state, data, atts, raw };
}

/* ---------- basics ---------- */
test("module loads without Electron", () => {
  const out = execFileSync(process.execPath, ["-e", "const v=require('./src/vault.js'); process.stdout.write(typeof v.open)"], { cwd: path.join(__dirname, ".."), env: { ...process.env, NODE_PATH: "" } }).toString();
  assert.equal(out, "function");
  const src = fs.readFileSync(path.join(__dirname, "../src/vault.js"), "utf8");
  assert.ok(!/require\(["']electron["']\)/.test(src));
});

test("round trip: create, store, save, open, read; header layout; inspect", async () => {
  const dir = newDir();
  const v = await makeVault(dir);
  const r = await V.save(v.state, v.data, { now: T0 });
  assert.equal(r.at, T0);
  assert.equal(r.backup, "A 2026-01-10.enc");
  const text = fs.readFileSync(v.file, "utf8");
  assert.ok(text.startsWith('{"v":3,"app":"RedactPad","id":"'));
  assert.ok(text.indexOf('"iv":"') < 4096 && text.indexOf('"iv":"') < text.indexOf('"chk"'));
  assert.ok(!text.includes("secret body"));
  const o = await V.open(v.file, PW, { now: T0 + 1000 });
  assert.deepEqual(o.data, v.data);
  assert.equal(o.storeName, "A files");
  assert.deepEqual(o.missing, []);
  assert.equal(o.adopted, undefined);
  for (const a of v.atts) assert.ok((await V.readAttachment(o.state, a.id)).equals(v.raw[a.id]));
  // store layout
  const sj = JSON.parse(fs.readFileSync(path.join(dir, "A files", "store.json"), "utf8"));
  assert.deepEqual(sj, { v: 1, vault: o.state.vaultId, owner: "A.enc" });
  assert.match(fs.readFileSync(path.join(dir, "A files", "README.txt"), "utf8"), /^This folder belongs to A\.enc\./);
  assert.ok(fs.readFileSync(path.join(dir, "A files", "attachments", v.atts[0].id + ".rpa")).subarray(0, 4).equals(Buffer.from("RPA1")));
  const info = await V.inspect(v.file);
  assert.equal(info.kind, "vault"); assert.equal(info.v, 3); assert.equal(info.id, o.state.vaultId); assert.ok(info.size > 0 && info.mtime > 0);
  assert.equal((await V.inspect(path.join(dir, "nope.enc"))).kind, "unknown");
  fs.writeFileSync(path.join(dir, "x.txt"), "hello");
  assert.equal((await V.inspect(path.join(dir, "x.txt"))).kind, "unknown");
  assert.equal((await V.inspect(dir)).kind, "unknown");
  // create refuses an existing file; save rejects invalid data
  await rejectsCode(V.create(v.file, PW, sample()), "exists");
  await rejectsCode(V.save(o.state, { boards: "x" }), "invalid");
  await rejectsCode(V.save(o.state, [1, 2]), "invalid");
  // wipe locks everything
  V.wipe(o.state);
  await rejectsCode(V.save(o.state, v.data), "locked");
  await rejectsCode(V.readAttachment(o.state, v.atts[0].id), "locked");
});

test("wrong password vs damaged (chk)", async () => {
  const dir = newDir();
  const { file } = await V.create(path.join(dir, "A.enc"), PW, sample(), { now: T0 }).then(r => ({ file: r.state.file }));
  await rejectsCode(V.open(file, "wrong password", { now: T0 }), "password");
  const box = JSON.parse(fs.readFileSync(file, "utf8"));
  const d = Buffer.from(box.data, "base64"); d[5] ^= 1; box.data = d.toString("base64");
  fs.writeFileSync(file, JSON.stringify(box));
  await rejectsCode(V.open(file, PW, { now: T0 }), "damaged");
  await rejectsCode(V.open(file, "wrong password", { now: T0 }), "password");
  // not a vault at all
  fs.writeFileSync(path.join(dir, "n.enc"), "just text");
  await rejectsCode(V.open(path.join(dir, "n.enc"), PW), "notvault");
  fs.writeFileSync(path.join(dir, "j.enc"), JSON.stringify({ hello: 1 }));
  await rejectsCode(V.open(path.join(dir, "j.enc"), PW), "notvault");
  await rejectsCode(V.open(path.join(dir, "missing.enc"), PW), "io");
});

test("KDF parameters from the file are never used: p=2^17 rejected fast; unknown v is newer", async () => {
  const dir = newDir();
  const { state } = await V.create(path.join(dir, "A.enc"), PW, sample(), { now: T0 });
  const box = JSON.parse(fs.readFileSync(state.file, "utf8"));
  for (const kdf of [{ N: 65536, r: 8, p: 2 ** 17 }, { N: 2 ** 20, r: 8, p: 1 }, { N: 65536, r: 8, p: 1, x: 1 }, "x"]) {
    fs.writeFileSync(state.file, JSON.stringify({ ...box, kdf }));
    const t = performance.now();
    await rejectsCode(V.open(state.file, PW), "newer");
    assert.ok(performance.now() - t < 100, "rejected before scrypt");
  }
  fs.writeFileSync(state.file, JSON.stringify({ ...box, v: 4 }));
  await rejectsCode(V.open(state.file, PW), "newer");
  // old format with a strange kdf
  fs.writeFileSync(state.file, JSON.stringify({ v: 2, kdf: { N: 2 ** 22, r: 8, p: 1 }, salt: box.salt, iv: box.iv, tag: box.tag, data: box.data }));
  const t = performance.now();
  await rejectsCode(V.open(state.file, PW), "newer");
  assert.ok(performance.now() - t < 100);
});

test("4-byte tag and malformed fields are rejected", async () => {
  const dir = newDir();
  const { state } = await V.create(path.join(dir, "A.enc"), PW, sample(), { now: T0 });
  const box = JSON.parse(fs.readFileSync(state.file, "utf8"));
  const short = Buffer.from(box.tag, "base64").subarray(0, 4).toString("base64");
  for (const bad of [{ tag: short }, { iv: Buffer.alloc(16).toString("base64") }, { salt: "!!!!" }, { chk: { ...box.chk, tag: short } }, { data: "abc" }]) {
    fs.writeFileSync(state.file, JSON.stringify({ ...box, ...bad }));
    await rejectsCode(V.open(state.file, PW, { now: T0 }), "damaged");
  }
});

test("change password: old fails, new works, attachments readable; old backup + old password can't read later data", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  await V.save(v.state, v.data, { now: T0 }); // daily backup with the old password
  await rejectsCode(V.changePassword(v.state, "nope", "new password 1", v.data, { now: T0 + 1 }), "password");
  await assert.rejects(V.changePassword(v.state, "nope", "new password 1", v.data), { message: "Current password is incorrect." });
  await V.changePassword(v.state, PW, "new password 1", v.data, { now: T0 + 2 });
  // data and an attachment added after the change
  const later = bytes(500), a2 = await V.storeAttachment(v.state, "later.txt", "text/plain", later);
  const data2 = sample([...v.atts, a2]); data2.boards[0].cards.push({ id: "c2", title: "Added later", body: "", attachments: [] });
  await V.save(v.state, data2, { now: T0 + DAY });
  await rejectsCode(V.open(v.file, PW, { now: T0 + DAY }), "password");
  const o = await V.open(v.file, "new password 1", { now: T0 + DAY });
  assert.deepEqual(o.data, data2);
  assert.ok((await V.readAttachment(o.state, v.atts[0].id)).equals(v.raw[v.atts[0].id]));
  assert.ok((await V.readAttachment(o.state, a2.id)).equals(later));
  // the old backup opened with the old password knows nothing added later
  const bdir = path.join(dir, "A files", "backups"), other = newDir();
  fs.copyFileSync(path.join(bdir, "A 2026-01-10.enc"), path.join(other, "Old.enc"));
  const old = await V.open(path.join(other, "Old.enc"), PW, { now: T0 + DAY });
  assert.equal(old.data.boards[0].cards.length, 1);
  assert.ok(!old.state.sys.keys[a2.id]);
  await rejectsCode(V.readAttachment(old.state, a2.id), "missing");
  await rejectsCode(V.open(path.join(other, "Old.enc"), "new password 1"), "password");
  // restore: changed password -> needsPassword, then with the old one
  const list = await V.listBackups(o.state);
  assert.deepEqual(list.map(b => [b.name, b.kind, b.date]), [["A 2026-01-11.enc", "daily", "2026-01-11"], ["A 2026-01-10.enc", "daily", "2026-01-10"]]);
  assert.deepEqual(await V.restoreBackup(o.state, "A 2026-01-10.enc", undefined, { now: T0 + DAY + 60000 }), { needsPassword: true });
  await rejectsCode(V.restoreBackup(o.state, "A 2026-01-10.enc", "bad pw", { now: T0 + DAY + 60000 }), "password");
  const r = await V.restoreBackup(o.state, "A 2026-01-10.enc", PW, { now: T0 + DAY + 60000 });
  assert.deepEqual(r.data, v.data);
  assert.deepEqual(r.missing, []);
  // vault stays on the CURRENT password; keys are a union so the later attachment is still readable after an undo
  const o2 = await V.open(v.file, "new password 1", { now: T0 + DAY + 120000 });
  assert.deepEqual(o2.data, v.data);
  assert.ok(o2.state.sys.keys[a2.id]);
  assert.ok((await V.readAttachment(o2.state, v.atts[0].id)).equals(v.raw[v.atts[0].id]));
  assert.ok(ls(bdir).some(f => / before restore\.enc$/.test(f)));
});

test("restore with the same password; before-restore copy; listBackups", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  await V.save(v.state, v.data, { now: T0 });
  const data2 = sample([]); data2.boards[0].name = "Changed";
  await V.save(v.state, data2, { now: T0 + DAY });
  const r = await V.restoreBackup(v.state, "A 2026-01-10.enc", undefined, { now: T0 + DAY + 3600e3, onProgress: () => {} });
  assert.deepEqual(r.data, v.data);
  const list = await V.listBackups(v.state);
  const br = list.find(b => b.kind === "before-restore");
  assert.ok(br && br.name === "A 2026-01-11 1300 before restore.enc", JSON.stringify(list));
  const o = await V.open(v.file, PW, { now: T0 + DAY + 3600e3 });
  assert.deepEqual(o.data, v.data);
  // the before-restore copy holds what was there before
  const back = await V.restoreBackup(o.state, br.name, undefined, { now: T0 + DAY + 7200e3 });
  assert.equal(back.data.boards[0].name, "Changed");
  await rejectsCode(V.restoreBackup(o.state, "../A.enc", undefined), "io");
  await rejectsCode(V.restoreBackup(o.state, "A 2020-01-01.enc", undefined), "io");
});

/* ---------- write protocol ---------- */
test("write protocol: EPERM on rename is retried, then falls back to copy; ENOSPC leaves the target untouched", async () => {
  const dir = newDir(), target = path.join(dir, "t.bin");
  fs.writeFileSync(target, "old");
  let calls = 0;
  hooks.rename = async (a, b) => { calls++; if (calls < 3) { const e = new Error("busy"); e.code = "EPERM"; throw e; } return fsp.rename(a, b); };
  try {
    await V.writeFileSafe(target, Buffer.from("new1"));
    assert.equal(calls, 3);
    assert.equal(fs.readFileSync(target, "utf8"), "new1");
    assert.deepEqual(ls(dir), ["t.bin"]);
    // always EPERM -> copy fallback after the retry budget
    calls = 0; hooks.retryBudget = 200;
    hooks.rename = async () => { calls++; const e = new Error("perm"); e.code = "EPERM"; throw e; };
    const t = Date.now();
    await V.writeFileSafe(target, Buffer.from("new2"));
    assert.ok(calls > 2 && Date.now() - t >= 150);
    assert.equal(fs.readFileSync(target, "utf8"), "new2");
    assert.deepEqual(ls(dir), ["t.bin"]);
    // ENOSPC while writing the tmp file
    hooks.rename = undefined;
    hooks.write = async () => { const e = new Error("full"); e.code = "ENOSPC"; throw e; };
    await rejectsCode(V.writeFileSafe(target, Buffer.from("new3")), "disk-full");
    assert.equal(fs.readFileSync(target, "utf8"), "new2");
    assert.deepEqual(ls(dir), ["t.bin"]);
    hooks.write = undefined;
    // other mappings
    await rejectsCode(V.writeFileSafe(path.join(dir, "nope", "x.bin"), Buffer.from("x")), "missing-drive");
    hooks.rename = async () => { const e = new Error("ro"); e.code = "EROFS"; throw e; };
    await rejectsCode(V.writeFileSafe(target, Buffer.from("x")), "read-only");
    assert.deepEqual(ls(dir), ["t.bin"]);
  } finally { clearHooks(); }
  // the real 3-second budget applies by default (one quick sanity check of the vault save path)
  const v = await makeVault(newDir(), "A.enc", 0);
  calls = 0;
  hooks.rename = async (a, b) => { if (++calls === 1) { const e = new Error("busy"); e.code = "EBUSY"; throw e; } return fsp.rename(a, b); };
  try { await V.save(v.state, v.data, { now: T0 }); } finally { clearHooks(); }
  assert.ok(calls >= 2);
  assert.deepEqual((await V.open(v.file, PW, { now: T0 })).data, v.data);
});

test("conflict detection and force", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 0);
  const a = await V.open(v.file, PW, { now: T0 }), b = await V.open(v.file, PW, { now: T0 });
  await V.save(b.state, { ...v.data, who: "b" }, { now: T0 + 1 });
  await rejectsCode(V.save(a.state, { ...v.data, who: "a" }, { now: T0 + 2 }), "conflict");
  assert.equal((await V.open(v.file, PW)).data.who, "b");
  await V.save(a.state, { ...v.data, who: "a" }, { now: T0 + 3, force: true });
  assert.equal((await V.open(v.file, PW)).data.who, "a");
  await V.save(a.state, { ...v.data, who: "a2" }, { now: T0 + 4 }); // our own writes never conflict
  // file gone, folder still there: "missing-file" (not missing-drive) unless forced; a forced save writes it again
  fs.renameSync(v.file, v.file + ".moved");
  await rejectsCode(V.save(a.state, v.data, { now: T0 + 5 }), "missing-file");
  await assert.rejects(V.save(a.state, v.data, { now: T0 + 5 }), e => e.message === "The vault file was deleted or moved.");
  assert.ok(!fs.existsSync(v.file), "nothing written without force");
  await V.save(a.state, { ...v.data, who: "again" }, { now: T0 + 6, force: true });
  assert.equal((await V.open(v.file, PW)).data.who, "again");
  await V.save(a.state, { ...v.data, who: "again2" }, { now: T0 + 7 }); // and later saves work without force
  assert.equal((await V.open(v.file, PW)).data.who, "again2");
  fs.rmSync(v.file + ".moved");
});

test("save: the vault's folder gone is still missing-drive, forced or not", async () => {
  const root = newDir(), dir = path.join(root, "usb");
  fs.mkdirSync(dir);
  const v = await makeVault(dir, "A.enc", 0);
  const a = await V.open(v.file, PW, { now: T0 });
  fs.renameSync(dir, dir + "-gone");
  await rejectsCode(V.save(a.state, v.data, { now: T0 + 1 }), "missing-drive");
  await rejectsCode(V.save(a.state, v.data, { now: T0 + 2, force: true }), "missing-drive");
  assert.equal(V.MESSAGES["missing-file"], "The vault file was deleted or moved.");
});

/* ---------- daily backups ---------- */
test("daily backup once per day, keep 7, foreign files untouched", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 0);
  const bdir = path.join(dir, "A files", "backups");
  assert.equal((await V.save(v.state, v.data, { now: T0 })).backup, "A 2026-01-10.enc");
  assert.equal((await V.save(v.state, v.data, { now: T0 + 3600e3 })).backup, undefined);
  assert.deepEqual(ls(bdir), ["A 2026-01-10.enc"]);
  // a new session on the same day doesn't write another one
  const o = await V.open(v.file, PW, { now: T0 + 7200e3 });
  assert.equal((await V.save(o.state, v.data, { now: T0 + 7200e3 })).backup, undefined);
  // foreign files: other vault id with the same pattern, other names
  const foreign = await V.create(path.join(newDir(), "A.enc"), PW, sample(), { now: T0 });
  fs.copyFileSync(foreign.state.file, path.join(bdir, "A 2026-01-01.enc"));
  fs.copyFileSync(foreign.state.file, path.join(bdir, "B 2025-12-31.enc"));
  fs.writeFileSync(path.join(bdir, "notes.txt"), "keep me");
  fs.writeFileSync(path.join(bdir, "A 2025-01-01.enc"), "not a vault");
  for (let d = 1; d <= 9; d++) await V.save(o.state, v.data, { now: T0 + d * DAY });
  const mine = ls(bdir).filter(f => /^A 2026-01-\d\d\.enc$/.test(f) && f !== "A 2026-01-01.enc");
  assert.deepEqual(mine, ["A 2026-01-13.enc", "A 2026-01-14.enc", "A 2026-01-15.enc", "A 2026-01-16.enc", "A 2026-01-17.enc", "A 2026-01-18.enc", "A 2026-01-19.enc"]);
  for (const f of ["A 2026-01-01.enc", "B 2025-12-31.enc", "notes.txt", "A 2025-01-01.enc"]) assert.ok(fs.existsSync(path.join(bdir, f)), f);
  const list = await V.listBackups(o.state);
  assert.equal(list.length, 7);
  assert.ok(list.every(b => b.kind === "daily" && b.size > 0));
  // backup failure is not fatal
  hooks.write = async (fh, buf, target) => { if (target.includes("backups")) { const e = new Error("full"); e.code = "ENOSPC"; throw e; } return fh.writeFile(buf); };
  let r;
  try { r = await V.save(o.state, { ...v.data, n: 1 }, { now: T0 + 20 * DAY }); } finally { clearHooks(); }
  assert.ok(r.at && !r.backup);
  assert.equal(r.backupError, "Today's backup could not be written: The disk is full.");
  assert.equal((await V.open(v.file, PW, { now: T0 + 20 * DAY })).data.n, 1);
  // something that isn't ours where the folder should be: never touched, a new own folder instead
  fs.rmSync(path.join(dir, "A files"), { recursive: true });
  fs.writeFileSync(path.join(dir, "A files"), "a file where the folder should be");
  r = await V.save(o.state, v.data, { now: T0 + 21 * DAY });
  assert.equal(r.backup, "A 2026-01-31.enc");
  assert.equal(fs.readFileSync(path.join(dir, "A files"), "utf8"), "a file where the folder should be");
  assert.ok(fs.existsSync(path.join(dir, "A files (2)", "backups", "A 2026-01-31.enc")));
  assert.equal((await V.open(v.file, PW, { now: T0 + 21 * DAY })).storeName, "A files (2)");
});

test("a daily backup opened in place is refused", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  await V.save(v.state, v.data, { now: T0 });
  await rejectsCode(V.open(path.join(dir, "A files", "backups", "A 2026-01-10.enc"), PW), "backup");
  assert.deepEqual(ls(path.join(dir, "A files", "backups")), ["A 2026-01-10.enc"]);
});

/* ---------- recovery ---------- */
test("truncated vault recovered from tmp, then from a backup", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  const d1 = { ...v.data, step: 1 }, d2 = { ...v.data, step: 2 };
  await V.save(v.state, d1, { now: T0 });             // daily backup holds step 1
  await V.save(v.state, d2, { now: T0 + 60e3 });
  fs.copyFileSync(v.file, v.file + ".0badf00d.tmp");   // an interrupted later write left this
  const full = fs.readFileSync(v.file);
  fs.writeFileSync(v.file, full.subarray(0, 300));
  const r1 = await V.open(v.file, PW, { now: T0 + 120e3 });
  assert.equal(r1.recovered.from, "tmp");
  assert.equal(r1.data.step, 2);
  const bdir = path.join(dir, "A files", "backups");
  const damaged = ls(bdir).filter(f => / damaged \d{4}-\d\d-\d\d \d{4}\.enc$/.test(f));
  assert.equal(damaged.length, 1);
  assert.equal(fs.readFileSync(path.join(bdir, damaged[0])).length, 300);
  assert.ok(fs.readFileSync(v.file).equals(full));
  assert.ok((await V.readAttachment(r1.state, v.atts[0].id)).equals(v.raw[v.atts[0].id]));
  // fresh tmp files are kept, old ones deleted after a successful open
  assert.ok(fs.existsSync(v.file + ".0badf00d.tmp"));
  fs.utimesSync(v.file + ".0badf00d.tmp", new Date(T0 - 2 * DAY), new Date(T0 - 2 * DAY));
  await V.open(v.file, PW, { now: T0 + 120e3 });
  assert.ok(!fs.existsSync(v.file + ".0badf00d.tmp"));
  // now no tmp: the newest daily backup
  fs.writeFileSync(v.file, full.subarray(0, full.length - 10));
  const r2 = await V.open(v.file, PW, { now: T0 + 180e3 });
  assert.equal(r2.recovered.from, "backup");
  assert.equal(r2.data.step, 1);
  assert.equal(ls(bdir).filter(f => / damaged /.test(f)).length, 2);
  // wrong password still says password-ish damaged; nothing recoverable -> damaged
  fs.writeFileSync(v.file, full.subarray(0, 200));
  await rejectsCode(V.open(v.file, "wrong password"), "damaged");
  fs.rmSync(path.join(dir, "A files"), { recursive: true });
  fs.writeFileSync(v.file, full.subarray(0, 200));
  await rejectsCode(V.open(v.file, PW), "damaged");
  assert.equal(fs.readFileSync(v.file).length, 200); // never overwritten without a recovery
});

/* ---------- export folder ---------- */
test("export folder opens like any vault", async () => {
  const dir = newDir(), dest = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  const seen = [];
  const folder = await V.exportBackup(v.state, dest, { now: T0, onProgress: p => seen.push(p) });
  assert.equal(path.basename(folder), "RedactPad backup 2026-01-10");
  assert.deepEqual(ls(folder), ["A files", "A.enc"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, "A files", "store.json"), "utf8")), { v: 1, vault: v.state.vaultId, owner: "A.enc" });
  assert.ok(fs.existsSync(path.join(folder, "A files", "README.txt")));
  assert.deepEqual(storeFiles(folder, "A files"), v.atts.map(a => a.id + ".rpa").sort());
  assert.deepEqual(seen.at(-1), { op: "export", done: 2, total: 2 });
  const o = await V.open(path.join(folder, "A.enc"), PW, { now: T0 });
  assert.deepEqual(o.data, v.data);
  assert.deepEqual(o.missing, []);
  for (const a of v.atts) assert.ok((await V.readAttachment(o.state, a.id)).equals(v.raw[a.id]));
  assert.equal(path.basename(await V.exportBackup(v.state, dest, { now: T0 })), "RedactPad backup 2026-01-10 (2)");
  // no attachments -> just the vault file
  const w = await makeVault(newDir(), "W.enc", 0);
  await V.save(w.state, w.data, { now: T0 });
  assert.deepEqual(ls(await V.exportBackup(w.state, dest, { now: T0 + DAY })), ["W.enc"]);
  await rejectsCode(V.exportBackup(w.state, path.join(dest, "nope"), { now: T0 }), "missing-drive");
});

/* ---------- migration ---------- */
for (const from of [1, 2]) {
  test(`v${from} vault with inline attachments: needsUpgrade writes nothing; upgrade; verified pre-2.0 copy`, async () => {
    const dir = newDir(), file = path.join(dir, "Old.enc");
    const imgs = [bytes(70000), bytes(1), Buffer.alloc(0)];
    const data = H.oldData(imgs);
    fs.writeFileSync(file, H.seal1x(data, PW, from));
    fs.writeFileSync(file + ".bak", H.seal1x(data, PW, from));
    const orig = fs.readFileSync(file), before = ls(dir);
    await rejectsCode(V.open(file, "wrong", {}), "password");
    const r = await V.open(file, PW, { now: T0 });
    assert.deepEqual(r, { needsUpgrade: { from, attachments: 4, bytes: 70003 } });
    assert.deepEqual(ls(dir), before);
    assert.ok(fs.readFileSync(file).equals(orig));
    assert.deepEqual(await V.inspect(file).then(i => [i.kind, i.v]), ["old", from]);
    const seen = [];
    const u = await V.open(file, PW, { upgrade: true, now: T0, onProgress: p => seen.push(p) });
    assert.deepEqual(u.upgraded, { from, backup: "Old before 2.0.enc" });
    assert.equal(u.storeName, "Old files");
    assert.deepEqual(u.missing, []);
    assert.deepEqual(seen.at(-1), { op: "upgrade", done: 4, total: 4 });
    const atts = u.data.boards[0].cards[0].attachments;
    assert.equal(atts.length, 3);
    for (const [i, a] of atts.entries()) {
      assert.deepEqual(Object.keys(a).sort(), ["id", "mime", "name", "size"]);
      assert.equal(a.size, imgs[i].length);
      assert.ok((await V.readAttachment(u.state, a.id)).equals(imgs[i]), "byte-for-byte");
    }
    assert.equal(atts[0].mime, "image/png"); assert.equal(atts[1].mime, "application/octet-stream");
    assert.equal(u.data.boards[0].cards[1].attachments[0].name, "trash.txt"); // nested places too
    const bdir = path.join(dir, "Old files", "backups");
    assert.ok(fs.readFileSync(path.join(bdir, "Old before 2.0.enc")).equals(orig));
    assert.ok(fs.existsSync(path.join(bdir, "Old 1.x safety copy.enc")) && !fs.existsSync(file + ".bak"));
    assert.equal((await V.inspect(file)).kind, "vault");
    assert.equal(storeFiles(dir, "Old files").length, 4);
    // reopen as v3; safety copies deleted 30 days after the upgrade
    const o = await V.open(file, PW, { now: T0 + 10 * DAY });
    assert.deepEqual(o.data, u.data);
    assert.ok(fs.existsSync(path.join(bdir, "Old before 2.0.enc")));
    await V.open(file, PW, { now: T0 + 31 * DAY });
    assert.ok(!fs.existsSync(path.join(bdir, "Old before 2.0.enc")) && !fs.existsSync(path.join(bdir, "Old 1.x safety copy.enc")));
  });
}

test("interrupted upgrade (crash after step 3) is retried cleanly", async () => {
  const dir = newDir(), file = path.join(dir, "Old.enc");
  const imgs = [bytes(3000), bytes(10)];
  fs.writeFileSync(file, H.seal1x(H.oldData(imgs), PW, 2));
  const orig = fs.readFileSync(file);
  hooks.afterUpgradeStep = n => { if (n === 3) throw new Error("killed"); };
  try { await rejectsCode(V.open(file, PW, { upgrade: true, now: T0 }), "io"); } finally { clearHooks(); }
  assert.ok(fs.readFileSync(file).equals(orig), "nothing committed");
  const storeJson = JSON.parse(fs.readFileSync(path.join(dir, "Old files", "store.json"), "utf8"));
  assert.equal(storeFiles(dir, "Old files").length, 3);
  const u = await V.open(file, PW, { upgrade: true, now: T0 + 1000 });
  assert.equal(u.state.vaultId, storeJson.vault, "same vault id reused");
  assert.equal(u.storeName, "Old files");
  assert.deepEqual(ls(dir).filter(f => f.startsWith("Old files")), ["Old files"]);
  assert.deepEqual(ls(path.join(dir, "Old files", "backups")), ["Old before 2.0.enc"]);
  for (const [i, a] of u.data.boards[0].cards[0].attachments.entries()) assert.ok((await V.readAttachment(u.state, a.id)).equals(imgs[i]));
  // the stray files from the first attempt are orphans that GC removes after 30 days (no backups yet)
  await V.gc(u.state, { now: T0 + DAY });
  const g = await V.gc(u.state, { now: T0 + 32 * DAY });
  assert.equal(g.deleted.length, 3);
  assert.equal(storeFiles(dir, "Old files").length, 3);
});

test("upgrade preflight: not enough space -> code space, nothing written", async () => {
  const dir = newDir(), file = path.join(dir, "Old.enc");
  fs.writeFileSync(file, H.seal1x(H.oldData([bytes(2 * 1048576)]), PW, 2));
  const before = ls(dir);
  hooks.statfs = async () => ({ bavail: 100, bsize: 4096 });
  try {
    await assert.rejects(V.open(file, PW, { upgrade: true, now: T0 }), e => e.code === "space" && /needs about \d+ MB of free space/.test(e.message));
  } finally { clearHooks(); }
  assert.deepEqual(ls(dir), before);
});

test("read-only folder: upgrade refused cleanly; a v3 vault still opens and reads", async () => {
  const dir = newDir(), file = path.join(dir, "Old.enc");
  fs.writeFileSync(file, H.seal1x(H.oldData([bytes(10)]), PW, 2));
  const before = ls(dir), ro = async () => { const e = new Error("ro"); e.code = "EROFS"; throw e; };
  hooks.write = ro;
  try { await rejectsCode(V.open(file, PW, { upgrade: true, now: T0 }), "readonly"); } finally { clearHooks(); }
  assert.deepEqual(ls(dir), before);
  const v = await makeVault(newDir(), "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  const b = path.join(path.dirname(v.file), "B.enc");
  fs.renameSync(v.file, b);
  hooks.write = ro;
  try {
    const o = await V.open(b, PW, { now: T0 + 1 });
    assert.deepEqual(o.adopted, { copied: 0, failed: 2, from: "A files" });
    for (const a of v.atts) assert.ok((await V.readAttachment(o.state, a.id)).equals(v.raw[a.id]));
    assert.equal((await V.gc(o.state, { now: T0 + 99 * DAY })).skipped, "store");
    await rejectsCode(V.save(o.state, v.data, { now: T0 + 2 }), "read-only");
    await rejectsCode(V.storeAttachment(o.state, "x", "", Buffer.from("x")), "read-only");
  } finally { clearHooks(); }
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(b), "A files", "store.json"), "utf8")).owner, "A.enc");
});

/* ---------- GC ---------- */
test("GC orphan rules: 30 days, re-referenced, vanished, clock going back, tmp files, foreign names", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 3);
  const [x, y, z] = v.atts, adir = path.join(dir, "A files", "attachments");
  // lastData references only x (create() data had none; no daily backup exists: create is not a save)
  v.state.lastData = sample([x]);
  fs.writeFileSync(path.join(adir, "notes.txt"), "foreign");
  fs.writeFileSync(path.join(adir, "ABCDEF0123456789ABCDEF0123456789.rpa"), "foreign");
  fs.writeFileSync(path.join(adir, "0123456789abcdef0123456789abcdef.rpa.bak"), "foreign");
  fs.writeFileSync(path.join(adir, "q.12345678.tmp"), "stale tmp");
  fs.utimesSync(path.join(adir, "q.12345678.tmp"), new Date(T0 - 2 * DAY), new Date(T0 - 2 * DAY));
  fs.writeFileSync(path.join(adir, "r.87654321.tmp"), "fresh tmp");
  fs.utimesSync(path.join(adir, "r.87654321.tmp"), new Date(T0), new Date(T0));
  // the vault file must be what we last wrote
  await V.save(v.state, v.state.lastData, { now: T0 });
  fs.rmSync(path.join(dir, "A files", "backups"), { recursive: true }); // no backups: no backup constraint
  let g = await V.gc(v.state, { now: T0 + 1000 });
  assert.deepEqual(g.deleted, []);
  assert.deepEqual(Object.keys(v.state.sys.orphans).sort(), [y.id, z.id].sort());
  assert.ok(!fs.existsSync(path.join(adir, "q.12345678.tmp")) && fs.existsSync(path.join(adir, "r.87654321.tmp")));
  // persisted: reopen sees the orphans
  const o = await V.open(v.file, PW, { now: T0 + 2000 });
  assert.equal(o.state.sys.orphans[y.id], T0 + 1000);
  // y re-referenced -> leaves orphans
  await V.save(o.state, sample([x, y]), { now: T0 + 3000 });
  fs.rmSync(path.join(dir, "A files", "backups"), { recursive: true });
  assert.equal(o.state.sys.orphans[y.id], undefined);
  // clock going back resets z
  g = await V.gc(o.state, { now: T0 - 5 * DAY });
  assert.equal(o.state.sys.orphans[z.id], T0 - 5 * DAY);
  g = await V.gc(o.state, { now: T0 + 25 * DAY - 1 }); // 30 days after the reset, not more
  assert.deepEqual(g.deleted, []);
  g = await V.gc(o.state, { now: T0 + 25 * DAY + 1 });
  assert.deepEqual(g.deleted, [z.id]);
  assert.ok(!fs.existsSync(path.join(adir, z.id + ".rpa")) && !o.state.sys.keys[z.id]);
  // vanished file leaves orphans
  o.state.sys.orphans["f".repeat(32)] = T0;
  await V.gc(o.state, { now: T0 + 26 * DAY });
  assert.equal(o.state.sys.orphans["f".repeat(32)], undefined);
  for (const f of ["notes.txt", "ABCDEF0123456789ABCDEF0123456789.rpa", "0123456789abcdef0123456789abcdef.rpa.bak"]) assert.ok(fs.existsSync(path.join(adir, f)), f);
  for (const a of [x, y]) assert.ok((await V.readAttachment(o.state, a.id)).equals(v.raw[a.id]));
});

test("GC oldest-backup constraint keeps every kept backup restorable", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  const [x, keep] = v.atts, adir = path.join(dir, "A files", "attachments");
  await V.save(v.state, sample([x, keep]), { now: T0 });              // daily backup references x
  await V.save(v.state, sample([keep]), { now: T0 + 3600e3 });
  await V.gc(v.state, { now: T0 + 7200e3 });
  assert.equal(v.state.sys.orphans[x.id], T0 + 7200e3);
  let g = await V.gc(v.state, { now: T0 + 40 * DAY });
  assert.deepEqual(g.deleted, [], "the 2026-01-10 backup still needs x");
  // an undo through restore re-references x; deleting it again restarts the clock
  const r = await V.restoreBackup(v.state, "A 2026-01-10.enc", undefined, { now: T0 + 40 * DAY + 1 });
  assert.equal(v.state.sys.orphans[x.id], undefined);
  assert.ok((await V.readAttachment(v.state, x.id)).equals(v.raw[x.id]));
  await V.save(v.state, sample([keep]), { now: T0 + 41 * DAY });       // daily backup of day 41 (no x)
  // seven more days of backups push the old ones out
  for (let d = 42; d <= 48; d++) await V.save(v.state, sample([keep]), { now: T0 + d * DAY });
  const names = ls(path.join(dir, "A files", "backups"));
  assert.ok(!names.includes("A 2026-01-10.enc"));
  g = await V.gc(v.state, { now: T0 + 49 * DAY });
  assert.deepEqual(g.deleted, []);
  g = await V.gc(v.state, { now: T0 + 80 * DAY });
  assert.deepEqual(g.deleted, [], "the before-restore copy's content (saved at T0+2h) predates x's orphan time");
  // drop the before-restore copy (kept 30 days from the first unlock that sees it, deleted on unlock) and every backup
  // is newer than x's orphan time
  const bname = r.before, bpath = path.join(dir, "A files", "backups", bname);
  const s1 = await V.open(v.file, PW, { now: T0 + 81 * DAY });
  assert.equal(s1.state.sys.seen[bname], T0 + 81 * DAY);
  await V.save(s1.state, sample([keep]), { now: T0 + 81 * DAY }); // persists sys.seen
  assert.ok(fs.existsSync(bpath), "kept: first seen today");
  assert.ok(fs.existsSync(bpath) && (await V.open(v.file, PW, { now: T0 + 111 * DAY - 1 })) && fs.existsSync(bpath), "30 days, not more");
  const s15 = await V.open(v.file, PW, { now: T0 + 111 * DAY + 1 });
  assert.ok(!fs.existsSync(bpath));
  for (let d = 112; d <= 119; d++) await V.save(s15.state, sample([keep]), { now: T0 + d * DAY });
  assert.equal(s15.state.sys.seen[bname], undefined);
  const s2 = await V.open(v.file, PW, { now: T0 + 120 * DAY });
  g = await V.gc(s2.state, { now: T0 + 120 * DAY });
  assert.deepEqual(g.deleted, [x.id]);
  // every kept backup still restores with all its attachments
  for (const b of await V.listBackups(s2.state)) {
    const other = newDir();
    fs.copyFileSync(path.join(dir, "A files", "backups", b.name), path.join(other, "A.enc"));
    fs.cpSync(path.join(dir, "A files"), path.join(other, "A files"), { recursive: true });
    const ob = await V.open(path.join(other, "A.enc"), PW, { now: T0 + 120 * DAY });
    assert.deepEqual(ob.missing, [], b.name);
  }
  assert.ok(fs.existsSync(path.join(adir, keep.id + ".rpa")));
  void r;
});

test("GC refuses a store it doesn't own, a changed vault file, missing files, unreadable copies", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, sample([v.atts[0]]), { now: T0 });
  const sjPath = path.join(dir, "A files", "store.json"), sj = fs.readFileSync(sjPath, "utf8");
  fs.writeFileSync(sjPath, JSON.stringify({ v: 1, vault: v.state.vaultId, owner: "Other.enc" }));
  assert.equal((await V.gc(v.state, { now: T0 + 99 * DAY })).skipped, "store");
  fs.writeFileSync(sjPath, JSON.stringify({ v: 1, vault: "0".repeat(32), owner: "A.enc" }));
  assert.equal((await V.gc(v.state, { now: T0 + 99 * DAY })).skipped, "store");
  fs.writeFileSync(sjPath, sj);
  // the file on disk changed under us
  const other = await V.open(v.file, PW, { now: T0 });
  await V.save(other.state, sample([v.atts[0]]), { now: T0 + 1 });
  assert.equal((await V.gc(v.state, { now: T0 + 99 * DAY })).skipped, "conflict");
  // a referenced file is missing
  fs.renameSync(path.join(dir, "A files", "attachments", v.atts[0].id + ".rpa"), path.join(dir, "moved.rpa"));
  assert.equal((await V.gc(other.state, { now: T0 + 99 * DAY })).skipped, "missing");
  fs.renameSync(path.join(dir, "moved.rpa"), path.join(dir, "A files", "attachments", v.atts[0].id + ".rpa"));
  // a copy with another password in the same folder: we can't know what it needs
  fs.copyFileSync(v.file, path.join(dir, "B.enc"));
  const b = await V.open(path.join(dir, "B.enc"), PW, { now: T0 + 2 });
  await V.changePassword(b.state, PW, "another password", b.data, { now: T0 + 3 });
  assert.equal((await V.gc(other.state, { now: T0 + 99 * DAY })).skipped, "sibling");
  fs.rmSync(path.join(dir, "B.enc"));
  const g = await V.gc(other.state, { now: T0 + 99 * DAY });
  assert.equal(g.skipped, undefined);
  assert.ok(fs.existsSync(path.join(dir, "A files", "attachments", v.atts[0].id + ".rpa")));
});

/* ---------- ownership scenarios ---------- */
// Every vault opens twice 31 days apart (GC after each open, plus extra GC passes); every attachment any vault
// references must stay readable from it, and nothing referenced anywhere may be deleted.
async function lifecycle(vaults, { rounds = [0, 31, 62], start = T0 + DAY } = {}) {
  const results = [];
  for (const d of rounds) {
    for (const v of vaults) {
      const t = start + d * DAY;
      const o = await V.open(v.file, v.pw || PW, { now: t });
      results.push({ file: v.file, day: d, missing: o.missing, adopted: o.adopted, storeName: o.storeName });
      await V.save(o.state, o.data, { now: t });
      const g1 = await V.gc(o.state, { now: t + 1000 }), g2 = await V.gc(o.state, { now: t + 31 * DAY });
      v.gcRuns = (v.gcRuns || 0) + (g1.skipped ? 0 : 1) + (g2.skipped ? 0 : 1);
      for (const id of V.refsOf(o.data)) {
        const buf = await V.readAttachment(o.state, id).catch(e => e);
        assert.ok(Buffer.isBuffer(buf), `${path.basename(v.file)} day ${d}: ${id} unreadable (${buf.message})`);
        if (v.raw && v.raw[id]) assert.ok(buf.equals(v.raw[id]));
      }
      V.wipe(o.state);
    }
  }
  return results;
}
const rawOf = (...vs) => Object.assign({}, ...vs.map(v => v.raw));

test("ownership: copy in the same folder", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 3);
  await V.save(v.state, v.data, { now: T0 });
  fs.copyFileSync(v.file, path.join(dir, "A - Copy.enc"));
  // the original drops x; the copy still needs it
  await V.save(v.state, sample(v.atts.slice(1)), { now: T0 + 1 });
  const res = await lifecycle([{ file: v.file, raw: v.raw }, { file: path.join(dir, "A - Copy.enc"), raw: v.raw }]);
  const copy0 = res.find(r => r.file.endsWith("A - Copy.enc") && r.day === 0);
  assert.equal(copy0.storeName, "A - Copy files");
  assert.deepEqual(copy0.adopted, { copied: 3, failed: 0, from: "A files" });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "A files", "store.json"), "utf8")).owner, "A.enc");
  assert.equal(storeFiles(dir, "A - Copy files").length, 3);
});

test("ownership: conflicted copy that references a file the original dropped (copy opened late)", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  const w = bytes(4321), aw = await V.storeAttachment(v.state, "w.bin", "", w);
  const withW = sample([...v.atts, aw]);
  await V.save(v.state, withW, { now: T0 + 1 });
  fs.copyFileSync(v.file, path.join(dir, "A (conflicted copy).enc"));
  await V.save(v.state, sample(v.atts), { now: T0 + 2 });        // the original no longer references w
  const raw = { ...v.raw, [aw.id]: w };
  const orig = { file: v.file, raw }, copy = { file: path.join(dir, "A (conflicted copy).enc"), raw };
  // 62 days of the original alone (GC passes included), then the copy opens for the first time
  await lifecycle([orig], { rounds: [0, 31, 62] });
  assert.ok(orig.gcRuns > 0, "GC really ran");
  assert.ok(fs.existsSync(path.join(dir, "A files", "attachments", aw.id + ".rpa")), "kept for the copy in the same folder");
  const res = await lifecycle([copy, orig], { rounds: [93, 124] });
  assert.deepEqual(res[0].adopted, { copied: 3, failed: 0, from: "A files" });
});

test("ownership: export folder opened next to the original", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  const folder = await V.exportBackup(v.state, dir, { now: T0 });
  await V.save(v.state, sample([v.atts[1]]), { now: T0 + 1 });  // the original drops one
  const exp = { file: path.join(folder, "A.enc"), raw: v.raw };
  const res = await lifecycle([{ file: v.file, raw: v.raw }, exp]);
  assert.ok(res.filter(r => r.file === exp.file).every(r => r.storeName === "A files" && !r.adopted && !r.missing.length));
  assert.equal(storeFiles(folder, "A files").length, 2);
});

test("ownership: default name recreated next to an old companion folder", async () => {
  const dir = newDir(), away = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  fs.renameSync(v.file, path.join(away, "A.enc"));                  // the vault file leaves; its folder stays
  const n2 = await V.create(path.join(dir, "A.enc"), PW, sample(), { now: T0 + 1 });
  assert.equal(n2.storeName, "A files (2)");
  const nb = bytes(77), na = await V.storeAttachment(n2.state, "n.bin", "", nb);
  await V.save(n2.state, sample([na]), { now: T0 + 2 });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "A files (2)", "store.json"), "utf8")).owner, "A.enc");
  // the new vault lives 62 days; the old folder is untouched
  const before = storeFiles(dir, "A files");
  const fresh = { file: path.join(dir, "A.enc"), raw: { [na.id]: nb } };
  await lifecycle([fresh]);
  assert.ok(fresh.gcRuns > 0);
  assert.deepEqual(storeFiles(dir, "A files"), before);
  // the old vault opened away from its folder: missing, no GC
  const oa = await V.open(path.join(away, "A.enc"), PW, { now: T0 + 70 * DAY });
  assert.equal(oa.missing.length, 2);
  assert.equal((await V.gc(oa.state, { now: T0 + 200 * DAY })).skipped, "store");
  // brought back under another name: it copies from the old folder and never claims it (its owner name exists)
  fs.renameSync(path.join(away, "A.enc"), path.join(dir, "A old.enc"));
  const res = await lifecycle([{ file: path.join(dir, "A old.enc"), raw: v.raw }, fresh], { rounds: [80, 111] });
  assert.equal(res[0].storeName, "A old files");
  assert.deepEqual(res[0].adopted, { copied: 2, failed: 0, from: "A files" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "A files", "store.json"), "utf8")).owner, "A.enc");
});

test("ownership: vault renamed (owner rewritten)", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  fs.renameSync(v.file, path.join(dir, "B.enc"));
  const b = { file: path.join(dir, "B.enc"), raw: v.raw };
  const res = await lifecycle([b]);
  assert.ok(res.every(r => r.storeName === "A files" && !r.adopted && !r.missing.length));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "A files", "store.json"), "utf8")).owner, "B.enc");
  assert.ok(b.gcRuns > 0);
  assert.ok(!ls(dir).includes("B files"));
});

test("ownership: vault moved without its folder, folder brought back later", async () => {
  const dir = newDir(), dir2 = newDir();
  const v = await makeVault(dir, "A.enc", 2);
  await V.save(v.state, v.data, { now: T0 });
  fs.renameSync(v.file, path.join(dir2, "A.enc"));
  const o = await V.open(path.join(dir2, "A.enc"), PW, { now: T0 + DAY });
  assert.deepEqual(o.missing.sort(), v.atts.map(a => a.id).sort());
  await rejectsCode(V.readAttachment(o.state, v.atts[0].id), "missing");
  assert.equal((await V.gc(o.state, { now: T0 + DAY })).skipped, "store");
  // a new attachment while separated creates a fresh own folder there
  const w = bytes(99), aw = await V.storeAttachment(o.state, "w.bin", "", w);
  await V.save(o.state, sample([...v.atts, aw]), { now: T0 + DAY + 1 });
  assert.equal((await V.gc(o.state, { now: T0 + 40 * DAY })).skipped, "missing");
  assert.ok(fs.existsSync(path.join(dir2, "A files", "attachments", aw.id + ".rpa")));
  // the folder comes back (merged into the one that now exists)
  fs.cpSync(path.join(dir, "A files"), path.join(dir2, "A files"), { recursive: true, force: false });
  const res = await lifecycle([{ file: path.join(dir2, "A.enc"), raw: { ...v.raw, [aw.id]: w } }], { rounds: [41, 72] });
  assert.ok(res.every(r => !r.missing.length));
  assert.equal(storeFiles(dir2, "A files").length, 3);
});

test("adoption that can't copy keeps reading from the other folder and GC stays off", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  await V.save(v.state, v.data, { now: T0 });
  fs.copyFileSync(v.file, path.join(dir, "C.enc"));
  hooks.write = async (fh, buf, target) => { if (target.endsWith(".rpa")) { const e = new Error("full"); e.code = "ENOSPC"; throw e; } return fh.writeFile(buf); };
  let o;
  try { o = await V.open(path.join(dir, "C.enc"), PW, { now: T0 + 1 }); } finally { clearHooks(); }
  assert.deepEqual(o.adopted, { copied: 0, failed: 1, from: "A files" });
  assert.ok((await V.readAttachment(o.state, v.atts[0].id)).equals(v.raw[v.atts[0].id]));
  assert.equal((await V.gc(o.state, { now: T0 + 99 * DAY })).skipped, "adopt");
});

test("relocate accepts only the same vault", async () => {
  const dir = newDir(), dir2 = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  await V.save(v.state, v.data, { now: T0 });
  const other = await V.create(path.join(dir2, "X.enc"), PW, sample(), { now: T0 });
  await rejectsCode(V.relocate(v.state, other.state.file), "mismatch");
  await rejectsCode(V.relocate(v.state, path.join(dir2, "none.enc")), "mismatch");
  fs.cpSync(dir, dir2 + "/moved", { recursive: true });
  const r = await V.relocate(v.state, path.join(dir2, "moved", "A.enc"));
  assert.equal(r.storeName, "A files");
  await V.save(v.state, v.data, { now: T0 + 1 });
  assert.ok((await V.readAttachment(v.state, v.atts[0].id)).equals(v.raw[v.atts[0].id]));
});

/* ---------- ids and names ---------- */
test("attachment ids are validated before any file access; store names can't escape the folder", async () => {
  const dir = newDir();
  const v = await makeVault(dir, "A.enc", 1);
  for (const bad of ["../../etc/passwd", "../A", "0".repeat(31) + "/", "0".repeat(32) + "/../x", "A".repeat(32), "", null, 5]) await rejectsCode(V.readAttachment(v.state, bad), "missing");
  await rejectsCode(V.readAttachment(v.state, "0".repeat(32)), "missing");
  v.state.sys.stores.push("../evil", "a/b", "..", "ok name");
  await V.save(v.state, v.data, { now: T0 });
  const o = await V.open(v.file, PW, { now: T0 });
  assert.deepEqual(o.state.sys.stores, ["A files", "ok name"]);
  // a too-large attachment is refused
  await rejectsCode(V.storeAttachment(v.state, "big", "", Buffer.alloc(25 * 1048576 + 1)), "too-large");
  const a = await V.storeAttachment(v.state, "../../evil\u0000name.png", "IMAGE/PNG; charset=x", new Uint8Array([1, 2, 3]));
  assert.equal(a.name, ".._.._evilname.png"); assert.equal(a.mime, "image/png"); assert.equal(a.size, 3); assert.match(a.id, /^[0-9a-f]{32}$/);
});

test("refsOf, normMime, cleanName", () => {
  const id = i => String(i).repeat(32).slice(0, 32);
  const data = { boards: [{ cards: [{ attachments: [{ id: id(1) }, { id: "bad" }], history: [{ attachments: [{ id: id(2) }] }] }] }],
    trash: [{ kind: "card", card: { attachments: [{ id: id(3) }] } }, { kind: "future", deep: { x: { attachments: [{ id: id(4) }] } } }],
    drafts: { k: { card: { attachments: [{ id: id(5) }, null, "x"] } } }, attachments: { id: id(6) } };
  assert.deepEqual([...V.refsOf(data)].sort(), [1, 2, 3, 4, 5].map(id));
  assert.deepEqual([...V.refsOf(null)], []);
  assert.equal(V.normMime("image/PNG"), "image/png");
  assert.equal(V.normMime("text/plain; charset=utf-8"), "text/plain");
  for (const bad of ["", "image", "image/png/x", "<b>/x", "a/b c", null, 3, "x".repeat(70) + "/a"]) assert.equal(V.normMime(bad), "application/octet-stream");
  assert.equal(V.cleanName(""), "file"); assert.equal(V.cleanName(".."), "file"); assert.equal(V.cleanName(null), "file");
  assert.equal(V.cleanName("a/b\\c"), "a_b_c");
  assert.equal(V.cleanName("x‮exe.txt\n"), "xexe.txt");
  assert.equal(V.cleanName("é".repeat(300)).length, 255);
  assert.equal(V.cleanName("a" + "😀".repeat(200)).length, 255 - 0 - (("a" + "😀".repeat(127)).length === 255 ? 0 : 1));
});

test("safeExternalUrl", () => {
  const ok = (raw, want) => assert.equal(V.safeExternalUrl(raw), want, raw);
  ok("https://example.com", "https://example.com/");
  ok("http://example.com/a?b=c#d", "http://example.com/a?b=c#d");
  ok("  https://example.com/x  ", "https://example.com/x");
  ok("https://bücher.de/", "https://xn--bcher-kva.de/");
  ok("https://пример.рф", "https://xn--e1afmkfd.xn--p1ai/");
  ok("mailto:a@b.com", "mailto:a@b.com");
  ok("mailto:a@b.com,c.d+e@f.org?subject=Hi there&body=Line 1%0ALine 2&cc=x@y.z&bcc=evil@x.com&attach=/etc/passwd",
    "mailto:a@b.com,c.d+e@f.org?subject=Hi%20there&body=Line%201%0ALine%202&cc=x@y.z");
  ok("MAILTO:a@b.com?SUBJECT=x", "mailto:a@b.com?subject=x");
  for (const bad of ["\u0000https://x", "java\tscript:alert(1)", "javascript:alert(1)", "https://user:pw@bank.com", "https://user@bank.com",
    "https://x.com/\nfoo", "https://x.com/\u0085", "file:///etc/passwd", "data:text/html,hi", "vbscript:x", "ftp://x.com", "//x.com", "x.com",
    "mailto:<a@b.com>", "mailto:a@b.com&x", "mailto:", "https://", "http:///", "",
    "https://x.com/" + "a".repeat(2049 - 14), null, 42, {}]) ok(bad, null);
  assert.equal(V.safeExternalUrl("https://x.com/" + "a".repeat(2048 - 14)).length, 2048);
  // %0D%0A inside a subject is fine once re-encoded (it is only text in the subject)
  assert.equal(V.safeExternalUrl("mailto:a@b.com?subject=a%0Db"), "mailto:a@b.com?subject=a%0Db");
});

/* ---------- share files ---------- */
test("share files: round trip, limits, sanitizing, wrong password", async () => {
  const dir = newDir(), f = path.join(dir, "card.rpshare");
  const att = bytes(5000);
  const card = { title: "Wi-Fi", body: "pw ||x||", color: "#123456", template: "wifi", fields: [{ key: "ssid", label: "Network name", value: "home", type: "text", id: "f1", changed: 5 }],
    tags: ["home", "Home", "#net work"], due: "2026-02-30", attachments: [{ name: "a/b.png", mime: "image/png", size: 5000, data: att }], pinned: true, history: [{ x: 1 }] };
  await rejectsCode(V.writeShare(f, card, "short"), "share-weak");
  assert.equal(await V.writeShare(f, card, "share password 1", { now: T0 }), f);
  assert.equal((await V.inspect(f)).kind, "share");
  const text = fs.readFileSync(f, "utf8");
  assert.ok(text.startsWith('{"v":1,"app":"RedactPad","type":"card","kdf":{"N":65536,"r":8,"p":1},"salt":'));
  const back = await V.readShare(f, "share password 1");
  assert.deepEqual(Object.keys(back).sort(), ["attachments", "body", "color", "due", "fields", "tags", "template", "title"]);
  assert.equal(back.title, "Wi-Fi"); assert.equal(back.due, ""); assert.deepEqual(back.tags, ["home", "net-work"]);
  assert.deepEqual(back.fields, [{ key: "ssid", label: "Network name", value: "home", type: "text" }]);
  assert.equal(back.attachments[0].name, "a_b.png"); assert.ok(back.attachments[0].data.equals(att)); assert.equal(back.attachments[0].size, 5000);
  await rejectsCode(V.readShare(f, "wrong password!"), "share");
  await assert.rejects(V.readShare(f, "wrong password!"), { message: "Wrong password, or this is not a RedactPad share file." });
  const v = await makeVault(dir, "A.enc", 0);
  await rejectsCode(V.readShare(v.file, "share password 1"), "share");
  await rejectsCode(V.open(f, PW), "notvault");
  // limits
  const many = Array.from({ length: 51 }, () => ({ name: "x", mime: "", data: Buffer.alloc(1) }));
  await rejectsCode(V.writeShare(f, { attachments: many }, "share password 1"), "share-too-big");
  await rejectsCode(V.writeShare(f, { attachments: [{ name: "x", data: Buffer.alloc(25 * 1048576 + 1) }] }, "share password 1"), "share-too-big");
  const big = Buffer.alloc(25 * 1048576);
  await assert.rejects(V.writeShare(f, { attachments: [big, big, big, big, Buffer.alloc(1)].map(data => ({ name: "x", data })) }, "share password 1"),
    { code: "share-too-big", message: "This card is too big to share (attachments over 100 MB). Turn off Include attachments." });
  // a hand-made share with hostile content is sanitized
  const hostile = { card: { title: { evil: 1 }, body: 42, color: "red;background:url(x)", template: "__proto__", fields: [{ key: "BAD KEY", label: "l".repeat(100), value: "v".repeat(20000), type: "script", extra: 1 }, "x", null],
    tags: [{}, "a,b", "x".repeat(40)], due: "2026-01-31", attachments: [{ name: "\u0000../../x", mime: "text/html<script>", data: Buffer.from("hi").toString("base64"), size: 999999 }], __proto__: { polluted: true }, extra: { deep: 1 } }, app: "x", at: 1 };
  fs.writeFileSync(f, H.sealShare(hostile, "share password 1"));
  const s = await V.readShare(f, "share password 1");
  assert.deepEqual(s, { title: "", body: "42", color: "#6652b5", template: "", fields: [{ key: "", label: "l".repeat(64), value: "v".repeat(10000), type: "text" }],
    tags: ["ab", "x".repeat(32)], due: "2026-01-31", attachments: [{ name: ".._.._x", mime: "application/octet-stream", size: 2, data: Buffer.from("hi") }] });
  assert.equal({}.polluted, undefined);
  fs.writeFileSync(f, H.sealShare(hostile, "share password 1", { N: 2 ** 20, r: 8, p: 1 }));
  await rejectsCode(V.readShare(f, "share password 1"), "newer");
});

/* ---------- regressions (review of the 2.0 main process / vault) ---------- */
const at26 = (m, d, h = 12) => new Date(2026, m - 1, d, h).getTime();
const BAD_CLOCK = new Date(2020, 0, 1, 9).getTime(); // dead CMOS battery / VM snapshot
async function assertBackupsRestorable(dir, state, t, base = "A") { // every kept backup opens with all its attachments
  for (const b of await V.listBackups(state)) {
    const other = newDir();
    fs.copyFileSync(path.join(dir, `${base} files`, "backups", b.name), path.join(other, `${base}.enc`));
    fs.cpSync(path.join(dir, `${base} files`), path.join(other, `${base} files`), { recursive: true });
    const ob = await V.open(path.join(other, `${base}.enc`), PW, { now: t });
    assert.deepEqual(ob.missing, [], b.name);
    V.wipe(ob.state);
  }
}

test("GC: a clock that was behind (then corrected) never deletes a file a kept backup references; today's backup is kept", async () => {
  const dir = newDir(), file = path.join(dir, "A.enc"), bdir = path.join(dir, "A files", "backups");
  const { state } = await V.create(file, PW, sample(), { now: at26(1, 9) });
  const X = await V.storeAttachment(state, "x.bin", "application/octet-stream", bytes(3000));
  for (let d = 10; d <= 16; d++) await V.save(state, sample([X]), { now: at26(1, d) }); // 7 daily backups, all reference X
  V.wipe(state);
  // one session with the clock in 2020: the card is deleted, GC runs
  let o = await V.open(file, PW, { now: BAD_CLOCK });
  const s = await V.save(o.state, sample(), { now: BAD_CLOCK + 60e3 });
  assert.equal(s.backup, "A 2020-01-01.enc");
  assert.ok(fs.existsSync(path.join(bdir, s.backup)), "the backup just written is never pruned");
  assert.equal(ls(bdir).length, 7, "the oldest other backup made room");
  assert.ok(!fs.existsSync(path.join(bdir, "A 2026-01-10.enc")));
  await V.gc(o.state, { now: BAD_CLOCK + 120e3 });
  assert.equal(o.state.sys.orphans[X.id], at26(1, 16), "marked no earlier than the newest kept backup");
  V.wipe(o.state);
  // clock corrected: GC at unlock and much later (no new backups) keeps X
  o = await V.open(file, PW, { now: at26(1, 17) });
  assert.deepEqual((await V.gc(o.state, { now: at26(1, 17) + 30e3 })).deleted, []);
  assert.deepEqual((await V.gc(o.state, { now: at26(3, 30) })).deleted, []);
  assert.ok(fs.existsSync(path.join(dir, "A files", "attachments", X.id + ".rpa")));
  await assertBackupsRestorable(dir, o.state, at26(3, 30));
  // a week of saves pushes every backup that references X out (the 2020 one first: pruned by save time); then X goes
  for (let d = 1; d <= 7; d++) await V.save(o.state, sample(), { now: at26(4, d) });
  assert.deepEqual(ls(bdir), [1, 2, 3, 4, 5, 6, 7].map(d => `A 2026-04-0${d}.enc`));
  assert.deepEqual((await V.gc(o.state, { now: at26(4, 8) })).deleted, [X.id]);
  await assertBackupsRestorable(dir, o.state, at26(4, 8));
});

test("GC: a clock that was ahead for one session never deletes a file the future-dated backup references", async () => {
  const dir = newDir(), file = path.join(dir, "A.enc");
  const { state } = await V.create(file, PW, sample(), { now: T0 });
  const X = await V.storeAttachment(state, "x.bin", "application/octet-stream", bytes(3000));
  await V.save(state, sample([X]), { now: T0 });
  await V.save(state, sample([X]), { now: T0 + 70 * DAY }); // clock 70 days ahead
  for (let d = 1; d <= 8; d++) { // corrected; X removed on day 1
    await V.save(state, sample(d === 1 ? [X] : []), { now: T0 + d * DAY });
    if (d === 1) await V.save(state, sample(), { now: T0 + d * DAY + 3600e3 });
  }
  await V.gc(state, { now: T0 + 2 * DAY });
  assert.equal(state.sys.orphans[X.id], T0 + 70 * DAY, "marked at the future-dated backup's time");
  for (let d = 3; d <= 45; d++) assert.deepEqual((await V.gc(state, { now: T0 + d * DAY })).deleted, [], "day " + d);
  assert.equal(state.sys.orphans[X.id], T0 + 70 * DAY, "a mark later than now is reset to the same safe time (no rewrite)");
  assert.ok(ls(path.join(dir, "A files", "backups")).includes("A 2026-03-21.enc"));
  await assertBackupsRestorable(dir, state, T0 + 46 * DAY);
});

test("GC: birth times count toward the newest backup time (a copy whose mtime was set back)", async () => {
  const dir = newDir(), v = await makeVault(dir, "A.enc", 2);
  const [x, keep] = v.atts;
  await V.save(v.state, sample([x, keep]), { now: T0 });
  await V.save(v.state, sample([keep]), { now: T0 + 3600e3 });
  hooks.birthtime = st => st.mtimeMs + 5 * DAY;
  try { await V.gc(v.state, { now: T0 + 7200e3 }); } finally { clearHooks(); }
  assert.equal(v.state.sys.orphans[x.id], T0 + 5 * DAY);
});

test("safety copies: a before-restore copy made with a wrong clock ages from when an unlock first saw it", async () => {
  const dir = newDir(), file = path.join(dir, "A.enc"), bdir = path.join(dir, "A files", "backups");
  const card = t => ({ boards: [{ id: "b", name: "B", cards: [{ id: "c", title: t, body: "", attachments: [] }] }] });
  const { state } = await V.create(file, PW, card("v0"), { now: at26(1, 9) });
  for (let d = 10; d <= 16; d++) await V.save(state, card("old " + d), { now: at26(1, d) });
  V.wipe(state);
  let o = await V.open(file, PW, { now: BAD_CLOCK });
  await V.save(o.state, card("work done while the clock was wrong"), { now: BAD_CLOCK + 60e3 });
  const r = await V.restoreBackup(o.state, "A 2026-01-15.enc", undefined, { now: BAD_CLOCK + 120e3 });
  assert.equal(r.before, "A 2020-01-01 0902 before restore.enc");
  V.wipe(o.state);
  const T = at26(1, 17), bp = path.join(bdir, r.before);
  o = await V.open(file, PW, { now: T }); // clock corrected
  assert.ok(fs.existsSync(bp), "not deleted by its (wrong) name date");
  assert.equal(o.state.sys.seen[r.before], T);
  await V.save(o.state, card("x"), { now: T }); // persists sys.seen
  V.wipe(o.state);
  o = await V.open(file, PW, { now: T + 30 * DAY - 1 });
  assert.ok(fs.existsSync(bp), "30 days, not more");
  V.wipe(o.state);
  o = await V.open(file, PW, { now: T + 30 * DAY + 1 });
  assert.ok(!fs.existsSync(bp), "deleted 30 days after an unlock first saw it");
  assert.equal(o.state.sys.seen[r.before], undefined);
  await V.save(o.state, card("y"), { now: T + 31 * DAY });
  // a copy made while the clock was ahead, first seen while it still was: the first-seen time is reset to now once the
  // clock is right, and the copy is kept until 30 days after the later of that and its own date
  const r2 = await V.restoreBackup(o.state, (await V.listBackups(o.state))[0].name, undefined, { now: T + 200 * DAY });
  const bp2 = path.join(bdir, r2.before);
  V.wipe(o.state);
  o = await V.open(file, PW, { now: T + 200 * DAY });
  assert.equal(o.state.sys.seen[r2.before], T + 200 * DAY);
  await V.save(o.state, card("z"), { now: T + 200 * DAY });
  V.wipe(o.state);
  o = await V.open(file, PW, { now: T + 32 * DAY }); // corrected
  assert.equal(o.state.sys.seen[r2.before], T + 32 * DAY, "reset to now");
  await V.save(o.state, card("w"), { now: T + 32 * DAY });
  V.wipe(o.state);
  o = await V.open(file, PW, { now: T + 100 * DAY });
  assert.ok(fs.existsSync(bp2), "kept: its own date is still to come");
  V.wipe(o.state);
  o = await V.open(file, PW, { now: T + 231 * DAY });
  assert.ok(!fs.existsSync(bp2));
  V.wipe(o.state);
});

test("adoption: a crash while copying leaves no file under the final name; the next open adopts again; export carries a good copy", async () => {
  const dir = newDir(), A = path.join(dir, "A.enc"), B = path.join(dir, "B.enc");
  const { state } = await V.create(A, PW, { boards: [] }, { now: T0 });
  const raw = bytes(200000), X = await V.storeAttachment(state, "contract.pdf", "application/pdf", raw);
  await V.save(state, { boards: [{ id: "b", name: "B", cards: [{ id: "c", title: "Contract", attachments: [X] }] }] }, { now: T0 });
  V.wipe(state);
  fs.copyFileSync(A, B);
  // child process dies halfway through writing the adopted file (power loss)
  const child = `const V = require(${JSON.stringify(path.resolve(__dirname, "../src/vault.js"))});
    V._testHooks.write = async (fh, buf, target) => { if (target.endsWith(".rpa")) { await fh.write(buf.subarray(0, buf.length >> 1)); await fh.sync(); process.exit(9); } await fh.writeFile(buf); };
    V.open(${JSON.stringify(B)}, ${JSON.stringify(PW)}, {}).then(() => process.exit(0));`;
  let status = 0;
  try { execFileSync(process.execPath, ["-e", child], { stdio: "ignore" }); } catch (e) { status = e.status; }
  assert.equal(status, 9);
  const own = path.join(dir, "B files", "attachments", X.id + ".rpa");
  assert.ok(!fs.existsSync(own), "nothing under the final name");
  let o = await V.open(B, PW, { now: T0 });
  assert.deepEqual(o.adopted, { copied: 1, failed: 0, from: "A files" });
  assert.ok(fs.readFileSync(own).equals(fs.readFileSync(path.join(dir, "A files", "attachments", X.id + ".rpa"))));
  V.wipe(o.state);
  // our copy damaged (cut short) while A's folder still has a good one: replaced on open
  fs.truncateSync(own, 1000);
  o = await V.open(B, PW, { now: T0 });
  assert.deepEqual(o.adopted, { copied: 1, failed: 0, from: "A files" });
  assert.equal(fs.statSync(own).size, raw.length + 32);
  // export uses the first copy that decrypts
  fs.truncateSync(own, 1000);
  const dest = newDir(), folder = await V.exportBackup(o.state, dest, { now: T0 });
  V.wipe(o.state);
  const e = await V.open(path.join(folder, "B.enc"), PW, { now: T0 });
  assert.ok((await V.readAttachment(e.state, X.id)).equals(raw));
  // moved with its (repaired) folder: still readable
  fs.truncateSync(own, 0); fs.rmSync(own);
  o = await V.open(B, PW, { now: T0 });
  const moved = newDir();
  fs.copyFileSync(B, path.join(moved, "B.enc")); fs.cpSync(path.join(dir, "B files"), path.join(moved, "B files"), { recursive: true });
  V.wipe(o.state);
  const m = await V.open(path.join(moved, "B.enc"), PW, { now: T0 });
  assert.deepEqual(m.missing, []);
  assert.ok((await V.readAttachment(m.state, X.id)).equals(raw));
});

test("attachment files are written atomically: no hard links (FAT drives) falls back to rename; never overwrites", async () => {
  const dir = newDir(), v = await makeVault(dir, "A.enc", 0), adir = path.join(dir, "A files", "attachments");
  hooks.link = async () => { const e = new Error("not supported"); e.code = "EPERM"; throw e; };
  let a;
  try { a = await V.storeAttachment(v.state, "a.bin", "x/y", bytes(500)); } finally { clearHooks(); }
  assert.deepEqual(ls(adir), [a.id + ".rpa"], "no tmp left");
  assert.equal((await V.readAttachment(v.state, a.id)).length, 500);
  // a write that fails halfway leaves nothing behind
  hooks.write = async (fh, buf) => { await fh.write(buf.subarray(0, 10)); const e = new Error("full"); e.code = "ENOSPC"; throw e; };
  try { await rejectsCode(V.storeAttachment(v.state, "b.bin", "x/y", bytes(500)), "disk-full"); } finally { clearHooks(); }
  assert.deepEqual(ls(adir), [a.id + ".rpa"]);
});

test("long operations stop at a safe point when the session ends: export removes its folder, GC writes nothing", async () => {
  const dir = newDir(), v = await makeVault(dir, "A.enc", 3);
  await V.save(v.state, v.data, { now: T0 });
  let n = 0;
  const dest = newDir();
  await rejectsCode(V.exportBackup(v.state, dest, { now: T0, cancelled: () => ++n > 1 }), "locked");
  assert.deepEqual(ls(dest), [], "the half-made export folder is removed");
  // GC: make y and z orphans, then cancel; nothing changes on disk or in sys
  await V.save(v.state, sample([v.atts[0]]), { now: T0 + 1000 });
  const before = fs.readFileSync(v.file);
  await rejectsCode(V.gc(v.state, { now: T0 + 2000, cancelled: () => true }), "locked");
  assert.deepEqual(v.state.sys.orphans, {});
  assert.ok(fs.readFileSync(v.file).equals(before));
  assert.deepEqual((await V.gc(v.state, { now: T0 + 3000, cancelled: () => false })).deleted, []);
  assert.equal(Object.keys(v.state.sys.orphans).length, 2);
  assert.equal(storeFiles(dir, "A files").length, 3);
});
