// Main-process tests: src/main.js with a stubbed electron and a fake vault (no Electron needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { loadMain, tick, wait } = require("./main-harness");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rp-main-"));
const ID = "0123456789abcdef0123456789abcdef";
const DATA = { boards: [{ id: "b1", name: "Home", cards: [] }] };
const isFail = r => r && r.ok === false && typeof r.error === "string" && r.error.length > 0;
const until = async (cond, ms = 3000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await wait(10); } };

/* ---------- window, hardening, single instance ---------- */
test("window: secure webPreferences, devTools only unpackaged, min size", async () => {
  const t = await loadMain();
  const wp = t.win.opts.webPreferences;
  assert.equal(wp.contextIsolation, true); assert.equal(wp.sandbox, true); assert.equal(wp.nodeIntegration, false);
  assert.equal(wp.devTools, true);
  assert.ok(wp.preload.endsWith("preload.js"));
  assert.equal(t.win.opts.minWidth, 900); assert.equal(t.win.opts.minHeight, 650);
  const p = await loadMain({ packaged: true });
  assert.equal(p.win.opts.webPreferences.devTools, false);
});

test("hardening: every web contents denies windows, navigation, redirects and webviews; default session denies permissions", async () => {
  const t = await loadMain();
  const wc = t.win.webContents;
  assert.deepEqual(wc.openHandlers[0]({ url: "https://evil.example" }), { action: "deny" });
  for (const ev of ["will-navigate", "will-redirect", "will-attach-webview"]) {
    let prevented = false;
    wc.emit(ev, { preventDefault: () => { prevented = true; } }, "https://evil.example");
    assert.ok(prevented, ev);
  }
  const ds = t.E.session.defaultSession;
  let answer = null;
  ds.permReq({}, "media", v => { answer = v; });
  assert.equal(answer, false);
  assert.equal(ds.permCheck({}, "clipboard-read"), false);
  // any other web contents created later gets the same treatment
  const other = new t.E.BrowserWindow({ show: false, webPreferences: {} });
  assert.deepEqual(other.webContents.openHandlers[0]({}), { action: "deny" });
});

test("single instance: a second instance quits without opening a window", async () => {
  const { createFakeElectron } = require("./fake-electron");
  const Module = require("module");
  const E = createFakeElectron();
  E.app.singleLock = false;
  const MAIN = path.resolve(__dirname, "../src/main.js");
  const orig = Module._load;
  Module._load = function (req, parent) { if (req === "electron") return E; if (req === "./vault.js" && parent?.filename === MAIN) return require("./fake-vault").createFakeVault(); return orig.apply(this, arguments); };
  try { delete require.cache[MAIN]; require(MAIN); } finally { Module._load = orig; }
  await tick();
  assert.equal(E.app.quitCalls, 1);
  assert.equal(E.BrowserWindow.all.length, 0);
});

test("IPC from any other web contents is refused", async () => {
  const t = await loadMain();
  await t.unlock();
  const stranger = { id: 99 };
  assert.ok(isFail(await t.invokeFrom(stranger, "vault:save", DATA)));
  assert.equal(await t.invokeFrom(stranger, "clipboard:copy", "x", 0), false);
  assert.equal(await t.invokeFrom(stranger, "vault:choose-existing"), null);
  assert.equal(t.V.calls.filter(c => c === "start:save").length, 0);
});

/* ---------- path allow-list ---------- */
test("allow-list: open/create/exists/share:open accept only paths main handed out", async () => {
  const t = await loadMain();
  t.V.seed("/v/a.enc", "pw-1234567", DATA);
  assert.deepEqual(await t.invoke("vault:open", "/v/a.enc", "pw-1234567"), { ok: false, error: "Choose the file again." });
  assert.equal(await t.invoke("vault:exists", "/v/a.enc"), false);
  assert.deepEqual(await t.invoke("vault:create", "/v/new.enc", "pw-1234567", DATA), { ok: false, error: "Choose the file again." });
  assert.deepEqual(await t.invoke("share:open", "/v/x.rpshare", "longpassword"), { ok: false, error: "Choose the file again." });
  assert.equal(t.V.calls.length, 0, "vault never touched");
  assert.equal(await t.choose("/v/a.enc"), "/v/a.enc");
  const r = await t.invoke("vault:open", "/v/a.enc", "pw-1234567");
  assert.equal(r.ok, true); assert.deepEqual(r.data, DATA); assert.equal(r.storeName, "a files"); assert.deepEqual(r.missing, []);
  // a path that only looks like it (relative / traversal spelling of something else) is still rejected
  assert.deepEqual(await t.invoke("vault:open", "/v/b/../b.enc", "pw-1234567"), { ok: false, error: "Choose the file again." });
  // the same file spelled differently resolves to the same allowed path
  assert.equal((await t.invoke("vault:open", "/v/x/../a.enc", "pw-1234567")).ok, true);
});

test("choose-new appends .enc and hands the path out; canceled dialogs return null", async () => {
  const t = await loadMain();
  t.E.dialog.next.push({ canceled: false, filePath: "/v/My vault" });
  assert.equal(await t.invoke("vault:choose-new"), "/v/My vault.enc");
  assert.equal(await t.invoke("vault:exists", "/v/My vault.enc"), false); // allowed but doesn't exist
  const r = await t.invoke("vault:create", "/v/My vault.enc", "pw-1234567", DATA);
  assert.deepEqual(r, { ok: true, storeName: "My vault files" });
  assert.equal(await t.invoke("vault:choose-new"), null);
  assert.equal(await t.invoke("vault:choose-existing"), null);
});

/* ---------- open / upgrade / errors ---------- */
test("open: needsUpgrade, then upgrade with progress events; error codes pass through", async () => {
  const t = await loadMain();
  t.V.seed("/v/old.enc", "pw-1234567", DATA, { old: true });
  await t.choose("/v/old.enc");
  assert.deepEqual(await t.invoke("vault:open", "/v/old.enc", "pw-1234567"), { ok: true, needsUpgrade: { from: 2, attachments: 1, bytes: 1234 } });
  assert.ok(isFail(await t.invoke("vault:save", DATA)), "no session after needsUpgrade");
  const r = await t.invoke("vault:open", "/v/old.enc", "pw-1234567", { upgrade: true });
  assert.equal(r.ok, true); assert.deepEqual(r.upgraded, { from: 2, backup: "vault before 2.0.enc" });
  assert.deepEqual(t.sent("app:progress"), [{ op: "upgrade", done: 1, total: 2 }, { op: "upgrade", done: 2, total: 2 }]);
  const w = await t.invoke("vault:open", "/v/old.enc", "nope");
  assert.equal(w.ok, false); assert.equal(w.code, "password"); assert.match(w.error, /Check your password/);
});

test("errors: VaultError sentences and codes pass through, anything else is generic (no paths leak)", async () => {
  const t = await loadMain();
  await t.unlock();
  t.V.fail.save = { code: "conflict", message: "This vault was changed by another copy of RedactPad." };
  assert.deepEqual(await t.invoke("vault:save", DATA), { ok: false, error: "This vault was changed by another copy of RedactPad.", code: "conflict" });
  const orig = t.V.save;
  t.V.save = async () => { throw new Error("EACCES: permission denied, open '/home/alex/secret/vault.enc'"); };
  const r = await t.invoke("vault:save", DATA);
  assert.equal(r.ok, false); assert.equal(r.code, "io"); assert.doesNotMatch(r.error, /alex|EACCES/);
  t.V.save = orig;
  const ok = await t.invoke("vault:save", DATA, { force: true });
  assert.equal(ok.ok, true); assert.equal(typeof ok.at, "number");
});

/* ---------- input validation of every handler ---------- */
test("validation: malformed arguments never reach the vault and never throw", async () => {
  const t = await loadMain();
  await t.unlock();
  t.V.calls.length = 0; t.E.dialog.calls.length = 0;
  const big = "x".repeat(4097);
  const cases = [
    ["vault:create", [42, "pw", DATA]], ["vault:open", [null, "pw"]], ["vault:open", ["/vaults/home.enc", ""]], ["vault:open", ["/vaults/home.enc", big]],
    ["vault:open", ["/vaults/home.enc", "pw-1234567", "upgrade"]],
    ["vault:save", [null]], ["vault:save", [{ boards: "x" }]], ["vault:save", [[]]], ["vault:save", [DATA, "force"]],
    ["vault:change-password", ["", "new", DATA]], ["vault:change-password", ["old", 5, DATA]], ["vault:change-password", ["old", "new", null]],
    ["backup:restore", ["../../etc/passwd"]], ["backup:restore", ["a/b.enc"]], ["backup:restore", [""]], ["backup:restore", ["x.enc", 7]], ["backup:restore", [{}]],
    ["att:store", ["a.png", "image/png", "not bytes"]], ["att:store", [7, "image/png", new Uint8Array(1)]], ["att:store", ["a", {}, new Uint8Array(1)]],
    ["att:read", ["../x"]], ["att:read", ["0123456789ABCDEF0123456789ABCDEF"]], ["att:read", [ID + "0"]], ["att:read", [null]],
    ["att:save", ["nope", "a.txt"]], ["att:save", [ID, 5]],
    ["export:card", [null]], ["export:card", [{ format: "exe", name: "a", content: "x" }]], ["export:card", [{ format: "md", name: 1, content: "x" }]], ["export:card", [{ format: "md", name: "a", content: 5 }]],
    ["share:export", [null, "longpassword"]], ["share:export", [{ title: "a" }, "short"]], ["share:export", [{ title: "a", attachments: [{ id: "../x" }] }, "longpassword"]],
    ["share:export", [{ title: "a", attachments: "x" }, "longpassword"]],
    ["share:open", [{}, "pw"]],
    ["lock:options", [null]], ["lock:options", [{ lockOnSleep: "yes", panicKey: "" }]], ["lock:options", [{ lockOnSleep: true, panicKey: "Alt+F4" }]],
    ["import:read", ["exe"]], ["import:read", [null]]
  ];
  for (const [ch, args] of cases) {
    const r = await t.invoke(ch, ...args);
    assert.ok(isFail(r), `${ch} ${JSON.stringify(args)} -> ${JSON.stringify(r)}`);
  }
  for (const [ch, args, want] of [
    ["clipboard:copy", [{}, 5], false], ["clipboard:copy", ["x", -1], false], ["clipboard:copy", ["x", "10"], false], ["clipboard:copy", ["x", Infinity], false],
    ["file:save", [5, "AAAA"], false], ["file:save", ["a.bin", "not base64!"], false],
    ["link:open", [42], false], ["link:open", [{ href: "https://x.com" }], false],
    ["vault:exists", [5], false], ["window:protect", ["yes"], false]
  ]) assert.equal(await t.invoke(ch, ...args), want, `${ch} ${JSON.stringify(args)}`);
  assert.deepEqual(t.V.calls, [], "vault untouched");
  assert.equal(t.E.dialog.calls.length, 0, "no dialog opened for bad input");
});

test("locked: every session call returns code 'locked' without opening dialogs", async () => {
  const t = await loadMain();
  for (const [ch, args] of [
    ["vault:save", [DATA]], ["vault:change-password", ["a", "b", DATA]], ["vault:export-backup", []], ["vault:locate", []], ["backup:list", []],
    ["backup:restore", ["x.enc"]], ["backup:show", []], ["store:show", []], ["att:pick", []], ["att:store", ["a", "b", new Uint8Array(2)]],
    ["att:read", [ID]], ["att:save", [ID, "a"]], ["export:card", [{ format: "md", name: "a", content: "x" }]], ["share:export", [{ title: "a" }, "longpassword"]],
    ["import:read", ["csv"]], ["lock:options", [{ lockOnSleep: true, panicKey: "" }]]
  ]) {
    const r = await t.invoke(ch, ...args);
    assert.equal(r.code, "locked", ch); assert.equal(r.ok, false, ch);
  }
  assert.deepEqual((await t.invoke("backup:list")).backups, []);
  assert.equal(await t.invoke("file:save", "a", "AAAA"), false);
  assert.equal(t.E.dialog.calls.length, 0);
});

/* ---------- FIFO queue ---------- */
test("queue: concurrent session operations run one at a time in arrival order", async () => {
  const t = await loadMain();
  await t.unlock();
  const att = (await t.invoke("att:store", "a.txt", "text/plain", new Uint8Array([1, 2, 3]))).att;
  t.V.calls.length = 0;
  t.V.delays = { save: 60, storeAttachment: 10, readAttachment: 30, changePassword: 5, listBackups: 1 };
  const results = await Promise.all([
    t.invoke("vault:save", DATA),
    t.invoke("att:store", "b.txt", "text/plain", new Uint8Array([4])),
    t.invoke("att:read", att.id),
    t.invoke("vault:save", { boards: [] }),
    t.invoke("vault:change-password", "pw-1234567", "pw-new-1234", DATA),
    t.invoke("backup:list")
  ]);
  assert.ok(results.every(r => r.ok), JSON.stringify(results));
  assert.equal(results[2].data, Buffer.from([1, 2, 3]).toString("base64"));
  assert.deepEqual(t.V.calls, ["start:save", "end:save", "start:storeAttachment", "end:storeAttachment", "start:readAttachment", "end:readAttachment",
    "start:save", "end:save", "start:changePassword", "end:changePassword", "start:listBackups", "end:listBackups"]);
});

test("queue: a failing operation doesn't stall the queue", async () => {
  const t = await loadMain();
  await t.unlock();
  t.V.fail.save = { code: "disk-full", message: "The disk is full." };
  const [a, b] = await Promise.all([t.invoke("vault:save", DATA), t.invoke("vault:save", DATA)]);
  assert.equal(a.code, "disk-full"); assert.equal(b.ok, true);
});

/* ---------- lock flows ---------- */
test("lock: vault:lock is queued behind saves already received; later saves fail with 'locked'", async () => {
  const t = await loadMain();
  await t.unlock();
  t.V.delays.save = 150;
  const save = t.invoke("vault:save", DATA);
  const lock = t.invoke("vault:lock");
  const after = t.invoke("vault:save", DATA);
  assert.equal((await save).ok, true);
  assert.equal(await lock, true);
  assert.equal((await after).code, "locked");
  assert.deepEqual(t.V.calls.slice(-3), ["start:save", "end:save", "wipe"]);
  assert.equal(t.V.wiped.length, 1);
  assert.ok(t.V.wiped[0].key.every(b => b === 0));
});

test("lock: suspend sends a 'sleep' request; without an answer main wipes after 2 s and sends app:locked", async () => {
  const t = await loadMain();
  await t.unlock();
  t.E.powerMonitor.emit("suspend");
  assert.deepEqual(t.sent("app:lock-request"), ["sleep"]);
  await wait(1700);
  assert.equal(t.V.wiped.length, 0, "not before the deadline");
  await until(() => t.V.wiped.length === 1);
  assert.deepEqual(t.sent("app:locked"), ["sleep"]);
  assert.equal((await t.invoke("vault:save", DATA)).code, "locked");
  assert.equal(await t.invoke("vault:lock"), true, "a late lock is harmless");
  assert.equal(t.V.wiped.length, 1);
});

test("lock: an answered request wipes without app:locked; lock-screen sends 'screen'", async () => {
  const t = await loadMain();
  await t.unlock();
  t.E.powerMonitor.emit("lock-screen");
  assert.deepEqual(t.sent("app:lock-request"), ["screen"]);
  t.E.powerMonitor.emit("lock-screen"); // repeated events while locking don't stack
  assert.equal(await t.invoke("vault:lock"), true);
  assert.equal(t.V.wiped.length, 1);
  await wait(2100);
  assert.deepEqual(t.sent("app:locked"), []);
  assert.deepEqual(t.sent("app:lock-request"), ["screen"]);
});

test("lock: lockOnSleep false ignores suspend and lock-screen; nothing happens while locked", async () => {
  const t = await loadMain();
  t.E.powerMonitor.emit("suspend");
  assert.deepEqual(t.sent("app:lock-request"), []);
  await t.unlock();
  assert.deepEqual(await t.invoke("lock:options", { lockOnSleep: false, panicKey: "" }), { ok: true, panicKey: "" });
  t.E.powerMonitor.emit("suspend"); t.E.powerMonitor.emit("lock-screen");
  assert.deepEqual(t.sent("app:lock-request"), []);
  await t.invoke("lock:options", { lockOnSleep: true, panicKey: "" });
  t.E.powerMonitor.emit("suspend");
  assert.deepEqual(t.sent("app:lock-request"), ["sleep"]);
  await t.invoke("vault:lock");
});

test("lock: the deadline doesn't wait for the queue; operations received before it finish with their key, then it is zeroed", async () => {
  const t = await loadMain();
  await t.unlock();
  await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F12" });
  t.V.delays.save = 1600;
  const running = t.invoke("vault:save", DATA);
  await wait(20);
  const queued = t.invoke("vault:save", DATA);
  t.E.globalShortcut.press("CommandOrControl+Shift+F12");
  assert.deepEqual(t.sent("app:lock-request"), ["panic"]);
  await wait(1150); // panic deadline is 1 s
  assert.deepEqual(t.sent("app:locked"), ["panic"]);
  assert.equal(t.V.wiped.length, 0, "the running save still holds its key");
  assert.equal((await t.invoke("vault:save", DATA)).code, "locked", "a request received after the deadline fails");
  assert.equal((await running).ok, true, "the running save completed");
  assert.equal((await queued).ok, true, "a save received before the deadline completes (spec 4)");
  assert.equal(t.V.wiped.length, 1, "zeroed right after");
  assert.deepEqual(t.V.calls.slice(-5), ["start:save", "end:save", "start:save", "end:save", "wipe"]);
  assert.equal(t.E.globalShortcut.registered.size, 0, "panic hotkey released when locked");
});

test("panic: clipboard wiped only when it still holds our copy; minimize after 250 ms or on lock-covered", async () => {
  const t = await loadMain();
  await t.unlock();
  assert.deepEqual(await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F9" }), { ok: true, panicKey: "CommandOrControl+Shift+F9" });
  await t.invoke("clipboard:copy", "hunter2", 0);
  t.E.clipboard.writeText("something the user copied elsewhere");
  t.E.globalShortcut.press("CommandOrControl+Shift+F9");
  assert.equal(t.E.clipboard.text, "something the user copied elsewhere");
  assert.equal(t.win.minimized, 0);
  await wait(300);
  assert.equal(t.win.minimized, 1, "minimized after 250 ms without lock-covered");
  await t.invoke("vault:lock");

  const u = await loadMain();
  await u.unlock();
  await u.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F12" });
  await u.invoke("clipboard:copy", "hunter2", 0);
  u.E.globalShortcut.press("CommandOrControl+Shift+F12");
  assert.equal(u.E.clipboard.text, "", "our copy wiped");
  await wait(30);
  u.emit("app:lock-covered");
  assert.equal(u.win.minimized, 1, "minimized as soon as the cover is painted");
  assert.equal(await u.invoke("vault:lock"), true);
  await wait(300);
  assert.equal(u.win.minimized, 1, "only once");
  u.emit("app:lock-covered");
  assert.equal(u.win.minimized, 1, "stray lock-covered does nothing");
});

test("setLockOptions: taken accelerator warns, change re-registers, invalid rejected", async () => {
  const t = await loadMain();
  await t.unlock();
  t.E.globalShortcut.taken.add("CommandOrControl+Shift+F9");
  assert.deepEqual(await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F9" }), { ok: true, panicKey: "", warning: "That hotkey is used by another app." });
  assert.equal(t.E.globalShortcut.registered.size, 0);
  assert.deepEqual(await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F12" }), { ok: true, panicKey: "CommandOrControl+Shift+F12" });
  t.E.globalShortcut.taken.delete("CommandOrControl+Shift+F9");
  await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F9" });
  assert.deepEqual([...t.E.globalShortcut.registered.keys()], ["CommandOrControl+Shift+F9"]);
  const bad = await t.invoke("lock:options", { lockOnSleep: true, panicKey: "Ctrl+Alt+Delete" });
  assert.equal(bad.ok, false); assert.equal(bad.panicKey, "CommandOrControl+Shift+F9");
  await t.invoke("lock:options", { lockOnSleep: true, panicKey: "" });
  assert.equal(t.E.globalShortcut.registered.size, 0);
  t.E.app.emit("will-quit");
});

test("panic while locked: no request, but the window still minimizes", async () => {
  const t = await loadMain();
  await t.unlock();
  await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F12" });
  const press = t.E.globalShortcut.registered.get("CommandOrControl+Shift+F12");
  await t.invoke("vault:lock");
  press(); // a press that raced the unregister
  assert.deepEqual(t.sent("app:lock-request"), []);
  await wait(300);
  assert.equal(t.win.minimized, 1);
});

test("render process gone: the session is wiped", async () => {
  const t = await loadMain();
  await t.unlock();
  t.win.webContents.emit("render-process-gone", {}, { reason: "crashed" });
  assert.equal(t.V.wiped.length, 1);
});

/* ---------- quit ---------- */
test("quit: closing while unlocked asks for a 'quit' lock, then closes after vault:lock", async () => {
  const t = await loadMain();
  await t.unlock();
  t.win.close();
  assert.equal(t.win.destroyed, false);
  assert.deepEqual(t.sent("app:lock-request"), ["quit"]);
  t.win.close(); // pressing close again doesn't send another request
  assert.deepEqual(t.sent("app:lock-request"), ["quit"]);
  t.V.delays.save = 50;
  const save = t.invoke("vault:save", DATA); // the renderer's final save
  await t.invoke("vault:lock");
  assert.equal((await save).ok, true);
  assert.equal(t.win.destroyed, true);
  assert.equal(t.E.app.quitCalls, 1);
});

test("quit: a dead renderer can't block closing (deadline), and no close loop", async () => {
  const t = await loadMain();
  await t.unlock();
  t.win.webContents.send = () => { throw new Error("renderer gone"); };
  let closes = 0;
  t.win.on("close", () => closes++);
  t.win.close();
  await until(() => t.win.destroyed, 2600);
  assert.equal(t.V.wiped.length, 1);
  assert.equal(closes, 2);
});

test("quit: closing while locked closes right away; before-quit wipes our clipboard copy", async () => {
  const t = await loadMain();
  await t.invoke("clipboard:copy", "secret", 0);
  t.E.app.emit("before-quit");
  assert.equal(t.E.clipboard.text, "");
  t.win.close();
  assert.equal(t.win.destroyed, true);
  assert.deepEqual(t.sent("app:lock-request"), []);
});

/* ---------- clipboard ---------- */
test("clipboard: timed clear only if the clipboard still holds our text", async () => {
  const t = await loadMain();
  assert.equal(await t.invoke("clipboard:copy", "one", 0.05), true);
  await wait(120);
  assert.equal(t.E.clipboard.text, "");
  await t.invoke("clipboard:copy", "two", 0.05);
  t.E.clipboard.writeText("user text");
  await wait(120);
  assert.equal(t.E.clipboard.text, "user text");
  await t.invoke("clipboard:copy", "three", 0);
  await wait(60);
  assert.equal(t.E.clipboard.text, "three", "0 = never");
});

/* ---------- links ---------- */
test("openLink: only normalized http(s)/mailto URLs reach the shell", async () => {
  const t = await loadMain();
  assert.equal(await t.invoke("link:open", "https://example.com"), true);
  assert.equal(await t.invoke("link:open", "mailto:a@b.co?subject=Hi%20there&bcc=x@y.z&body=Yo"), true);
  for (const bad of ["javascript:alert(1)", "file:///C:/Windows/system32/calc.exe", "https://user:pw@bank.com/", "\u0000https://x.com", "java\tscript:alert(1)", "https://" + "a".repeat(2050) + ".com", ""])
    assert.equal(await t.invoke("link:open", bad), false, bad);
  assert.deepEqual(t.E.shell.opened, ["https://example.com/", "mailto:a@b.co?subject=Hi%20there&body=Yo"]);
  assert.equal(await t.invoke("app:open-site"), true);
  assert.equal(t.E.shell.opened.at(-1), "https://justjibon.com");
});

/* ---------- attachments ---------- */
test("pickFiles: stores small files through the vault, skips files over 25 MB", async () => {
  const dir = tmp();
  const small = path.join(dir, "photo.PNG"), big = path.join(dir, "movie.mp4"), folder = path.join(dir, "sub");
  fs.writeFileSync(small, Buffer.from([137, 80, 78, 71]));
  fs.closeSync(fs.openSync(big, "w")); fs.truncateSync(big, 25 * 1024 * 1024 + 1);
  fs.mkdirSync(folder);
  const t = await loadMain();
  await t.unlock();
  t.E.dialog.next.push({ canceled: false, filePaths: [small, big, folder, path.join(dir, "gone.txt")] });
  const r = await t.invoke("att:pick");
  assert.equal(r.ok, true);
  assert.equal(r.files.length, 1);
  assert.equal(r.files[0].name, "photo.PNG"); assert.equal(r.files[0].mime, "image/png"); assert.equal(r.files[0].size, 4);
  assert.deepEqual(r.skipped, [{ name: "movie.mp4", reason: "too-large" }, { name: "sub", reason: "unreadable" }, { name: "gone.txt", reason: "unreadable" }]);
  const back = await t.invoke("att:read", r.files[0].id);
  assert.equal(back.data, Buffer.from([137, 80, 78, 71]).toString("base64"));
  t.E.dialog.next.push({ canceled: true, filePaths: [] });
  assert.deepEqual(await t.invoke("att:pick"), { ok: true, files: [], skipped: [] });
});

test("storeAttachment / readAttachment / saveAttachment", async () => {
  const dir = tmp();
  const t = await loadMain();
  await t.unlock();
  t.E.dialog.calls.length = 0;
  const r = await t.invoke("att:store", "pasted\u0007image.png", "image/PNG", new Uint8Array([9, 8, 7]));
  assert.equal(r.ok, true); assert.match(r.att.id, /^[0-9a-f]{32}$/); assert.equal(r.att.mime, "image/png"); assert.equal(r.att.name, "pastedimage.png");
  const odd = await t.invoke("att:store", "a.bin", "not a mime", new Uint8Array([1]));
  assert.equal(odd.att.mime, "application/octet-stream");
  assert.match((await t.invoke("att:store", "big", "x/y", new Uint8Array(25 * 1024 * 1024 + 1))).error, /25 MB/);
  assert.deepEqual(await t.invoke("att:read", ID), { ok: false, error: "missing", code: "missing" });
  // decrypted only after the dialog closes (E1), so a missing file is reported once a target was chosen, and nothing is written
  const none = path.join(dir, "none.png");
  t.E.dialog.next.push({ canceled: false, filePath: none });
  assert.deepEqual(await t.invoke("att:save", ID, "a.png"), { ok: false, error: "missing", code: "missing" });
  assert.ok(!fs.existsSync(none), "nothing written for a missing file");
  const target = path.join(dir, "out.png");
  t.E.dialog.next.push({ canceled: false, filePath: target });
  assert.deepEqual(await t.invoke("att:save", r.att.id, "../..\\evil\u0001:name.png"), { ok: true, file: target });
  const def = t.E.dialog.calls.at(-1)[1].defaultPath;
  assert.doesNotMatch(def, /[\\/:\u0000-\u001f]/); assert.ok(def.endsWith("name.png"));
  assert.deepEqual([...fs.readFileSync(target)], [9, 8, 7]);
  assert.equal(await t.invoke("att:save", r.att.id, "a.png").then(x => x.canceled), true);
});

test("saveFile (legacy inline data) writes through the write protocol", async () => {
  const dir = tmp();
  const t = await loadMain();
  await t.unlock();
  const target = path.join(dir, "legacy.txt");
  t.E.dialog.next.push({ canceled: false, filePath: target });
  assert.equal(await t.invoke("file:save", "legacy.txt", Buffer.from("hello").toString("base64")), true);
  assert.equal(fs.readFileSync(target, "utf8"), "hello");
  assert.ok(t.V.written.includes(target));
  assert.equal(await t.invoke("file:save", "x.txt", "AAAA"), false, "canceled");
});

/* ---------- import ---------- */
test("importReadFiles: limits, BOM stripping, skipped reasons", async () => {
  const dir = tmp();
  const w = (n, c) => { const p = path.join(dir, n); fs.writeFileSync(p, c); return p; };
  const csv = w("logins.csv", "\uFEFFname,url\nBank,https://bank.com\n");
  const bigCsv = path.join(dir, "huge.csv"); fs.closeSync(fs.openSync(bigCsv, "w")); fs.truncateSync(bigCsv, 10 * 1024 * 1024 + 1);
  const t = await loadMain();
  await t.unlock();
  t.E.dialog.next.push({ canceled: false, filePaths: [csv, bigCsv] });
  const r = await t.invoke("import:read", "csv");
  assert.deepEqual(r.files, [{ name: "logins.csv", text: "name,url\nBank,https://bank.com\n" }]);
  assert.equal(r.skipped.length, 1); assert.equal(r.skipped[0].name, "huge.csv");
  assert.deepEqual(t.E.dialog.calls.at(-1)[1].filters, [{ name: "CSV files", extensions: ["csv"] }]);
  assert.ok(t.E.dialog.calls.at(-1)[1].properties.includes("multiSelections"));

  const note = w("note.md", "# Hi\n\u00e9t\u00e9");
  const bigNote = w("long.txt", "x".repeat(1024 * 1024 + 1));
  const many = Array.from({ length: 51 }, (_, i) => w(`n${i}.txt`, "n" + i));
  t.E.dialog.next.push({ canceled: false, filePaths: [note, bigNote, ...many] });
  const r2 = await t.invoke("import:read", "text");
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.files[0], { name: "note.md", text: "# Hi\n\u00e9t\u00e9" });
  assert.deepEqual(r2.skipped[0], { name: "long.txt", reason: "too large for a note — attach it instead" });
  assert.equal(r2.files.length, 49, "50 files at most per import");
  assert.equal(r2.skipped.length, 4, JSON.stringify(r2.skipped.map(s => s.name)));
  assert.deepEqual(r2.skipped.slice(1).map(s => s.reason), Array(3).fill("more than 50 files at once"));
  assert.deepEqual(t.E.dialog.calls.at(-1)[1].filters, [{ name: "Text files", extensions: ["txt", "md", "markdown"] }]);

  // 20 MB total
  const parts = Array.from({ length: 3 }, (_, i) => { const p = path.join(dir, `p${i}.csv`); fs.writeFileSync(p, Buffer.alloc(8 * 1024 * 1024, 97)); return p; });
  t.E.dialog.next.push({ canceled: false, filePaths: parts });
  const r3 = await t.invoke("import:read", "csv");
  assert.equal(r3.files.length, 2); assert.equal(r3.skipped.length, 1); assert.match(r3.skipped[0].reason, /20 MB/);

  t.E.dialog.next.push({ canceled: true, filePaths: [] });
  assert.deepEqual(await t.invoke("import:read", "text"), { ok: false, canceled: true, files: [], skipped: [] });
});

/* ---------- export card ---------- */
test("exportCard md: sanitized default name, written via writeFileSafe", async () => {
  const dir = tmp();
  const t = await loadMain();
  await t.unlock();
  const target = path.join(dir, "card.md");
  t.E.dialog.next.push({ canceled: false, filePath: target });
  const r = await t.invoke("export:card", { format: "md", name: "My/Bank: login\u0000" + "z".repeat(300), content: "# Title\n\nBody" });
  assert.deepEqual(r, { ok: true, file: target });
  assert.equal(fs.readFileSync(target, "utf8"), "# Title\n\nBody");
  const opts = t.E.dialog.calls.at(-1)[1];
  assert.ok(opts.defaultPath.length <= 123 && opts.defaultPath.endsWith(".md"));
  assert.doesNotMatch(opts.defaultPath, /[\\/:\u0000]/);
  assert.deepEqual(await t.invoke("export:card", { format: "md", name: "a", content: "x" }), { ok: false, canceled: true });
  assert.match((await t.invoke("export:card", { format: "pdf", name: "a", content: "x".repeat(20 * 1024 * 1024 + 1) })).error, /too big/);
});

test("exportCard pdf: isolated in-memory session, CSP header, request filter, javascript off, A4, window destroyed", async () => {
  const dir = tmp();
  const t = await loadMain();
  await t.unlock();
  const target = path.join(dir, "card.pdf");
  t.E.dialog.next.push({ canceled: false, filePath: target });
  const html = "<!doctype html><title>x</title><p>Hello</p>";
  const r = await t.invoke("export:card", { format: "pdf", name: "Card", content: html });
  assert.deepEqual(r, { ok: true, file: target });
  assert.ok(fs.readFileSync(target, "utf8").startsWith("%PDF"));
  const [ses] = t.E.session.partitions;
  assert.match(ses.name, /^rp-pdf-[0-9a-f-]{36}$/);
  assert.ok(!ses.name.startsWith("persist:"));
  let perm = null; ses.permReq({}, "notifications", v => { perm = v; });
  assert.equal(perm, false); assert.equal(ses.permCheck({}, "media"), false);
  const cancel = url => new Promise(res => ses.beforeRequest({ url }, x => res(x.cancel)));
  assert.equal(await cancel("rp-pdf://export/card.html"), false);
  for (const u of ["https://evil.example/x.png", "file:///etc/passwd", "http://127.0.0.1/", "data:text/html,hi", "blob:x"]) assert.equal(await cancel(u), true, u);
  const pdfWin = t.E.BrowserWindow.all[1];
  const wp = pdfWin.opts.webPreferences;
  assert.equal(pdfWin.opts.show, false);
  assert.equal(wp.session, ses); assert.equal(wp.javascript, false); assert.equal(wp.sandbox, true); assert.equal(wp.contextIsolation, true); assert.equal(wp.nodeIntegration, false);
  assert.ok(!wp.preload);
  assert.equal(pdfWin.webContents.loaded.body, html);
  assert.equal(pdfWin.webContents.loaded.headers["content-security-policy"], "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  assert.deepEqual(pdfWin.webContents.printOpts, { pageSize: "A4", printBackground: true });
  assert.equal(pdfWin.destroyed, true);
  assert.deepEqual(pdfWin.webContents.openHandlers.map(f => f({}).action), ["deny", "deny"]);
  assert.ok(ses.calls.includes("protocol.unhandle:rp-pdf"));
  assert.equal(t.win.destroyed, false, "app window untouched");
});

/* ---------- share ---------- */
test("share: export embeds attachment bytes; open stores them into this vault; wrong password and short passwords refused", async () => {
  const dir = tmp();
  const t = await loadMain();
  await t.unlock();
  const att = (await t.invoke("att:store", "key.png", "image/png", new Uint8Array([5, 6]))).att;
  const file = path.join(dir, "Bank.rpshare");
  const card = { title: "Bank", body: "b", color: "#fff", template: "login", fields: [], tags: ["x"], due: "", attachments: [att], history: [{ secret: 1 }], id: "zzz" };
  assert.match((await t.invoke("share:export", card, "short")).error, /10 characters/);
  t.E.dialog.next.push({ canceled: false, filePath: file });
  assert.deepEqual(await t.invoke("share:export", card, "a-long-share-pw"), { ok: true, file });
  assert.equal(t.E.dialog.calls.at(-1)[1].defaultPath, "Bank.rpshare");
  const stored = t.V.shares.get(file);
  assert.deepEqual([...stored.card.attachments[0].data], [5, 6]);
  assert.equal(stored.card.attachments[0].name, "key.png");
  assert.equal(stored.card.history, undefined, "only card keys are shared"); assert.equal(stored.card.id, undefined);
  // too big by metadata: refused before any dialog
  const n = t.E.dialog.calls.length;
  assert.match((await t.invoke("share:export", { title: "x", attachments: [{ ...att, size: 101 * 1024 * 1024 }] }, "a-long-share-pw")).error, /too big to share/);
  assert.equal(t.E.dialog.calls.length, n);
  // missing attachment file
  t.E.dialog.next.push({ canceled: false, filePath: path.join(dir, "m.rpshare") });
  assert.match((await t.invoke("share:export", { title: "x", attachments: [{ id: ID, name: "gone.pdf", size: 1, mime: "application/pdf" }] }, "a-long-share-pw")).error, /missing/);

  assert.deepEqual(await t.invoke("share:pick"), { ok: false, canceled: true });
  t.E.dialog.next.push({ canceled: false, filePaths: [file] });
  assert.deepEqual(await t.invoke("share:pick"), { ok: true, file });
  const bad = await t.invoke("share:open", file, "wrong-password");
  assert.equal(bad.ok, false); assert.match(bad.error, /Wrong password/);
  const r = await t.invoke("share:open", file, "a-long-share-pw");
  assert.equal(r.ok, true);
  assert.equal(r.card.title, "Bank"); assert.equal(r.card.attachments.length, 1);
  assert.notEqual(r.card.attachments[0].id, att.id);
  assert.equal(r.card.attachments[0].data, undefined, "no bytes go to the renderer");
  assert.equal((await t.invoke("att:read", r.card.attachments[0].id)).data, Buffer.from([5, 6]).toString("base64"));
});

/* ---------- backups / folders / locate / export backup / password ---------- */
test("backups: list, restore with needsPassword, wrong password", async () => {
  const t = await loadMain();
  const v = t.V.seed("/vaults/home.enc", "pw-1234567", DATA);
  v.backups.push({ name: "home 2026-12-01.enc", kind: "daily", date: "2026-12-01", savedAt: 1, size: 10, data: { boards: [{ id: "old" }] }, password: "old-password" });
  v.backups.push({ name: "home 2026-12-02.enc", kind: "daily", date: "2026-12-02", savedAt: 2, size: 11, data: { boards: [{ id: "new" }] } });
  await t.choose("/vaults/home.enc");
  await t.invoke("vault:open", "/vaults/home.enc", "pw-1234567");
  const list = await t.invoke("backup:list");
  assert.deepEqual(list, { ok: true, backups: [
    { name: "home 2026-12-01.enc", kind: "daily", date: "2026-12-01", savedAt: 1, size: 10 },
    { name: "home 2026-12-02.enc", kind: "daily", date: "2026-12-02", savedAt: 2, size: 11 }] });
  assert.deepEqual(await t.invoke("backup:restore", "home 2026-12-02.enc"), { ok: true, data: { boards: [{ id: "new" }] } });
  assert.deepEqual(t.sent("app:progress").at(-1), { op: "restore", done: 1, total: 1 });
  assert.deepEqual(await t.invoke("backup:restore", "home 2026-12-01.enc"), { ok: true, needsPassword: true }, "spec 2 shape");
  assert.equal((await t.invoke("backup:restore", "home 2026-12-01.enc", "nope")).code, "password");
  assert.deepEqual(await t.invoke("backup:restore", "home 2026-12-01.enc", "old-password"), { ok: true, data: { boards: [{ id: "old" }] } });
});

test("showBackups / showStore reveal the companion folder only when it exists", async () => {
  const dir = tmp();
  const file = path.join(dir, "home.enc");
  const t = await loadMain();
  await t.unlock(file);
  assert.match((await t.invoke("store:show")).error, /doesn't exist yet/);
  assert.match((await t.invoke("backup:show")).error, /no backups yet/);
  fs.mkdirSync(path.join(dir, "home files", "backups"), { recursive: true });
  assert.deepEqual(await t.invoke("store:show"), { ok: true });
  assert.deepEqual(await t.invoke("backup:show"), { ok: true });
  assert.deepEqual(t.E.shell.paths, [path.join(dir, "home files"), path.join(dir, "home files", "backups")]);
});

test("locateVault: canceled, mismatch, success updates the session file", async () => {
  const t = await loadMain();
  const v = await t.unlock("/a/home.enc");
  assert.equal(v.ok, true);
  assert.deepEqual(await t.invoke("vault:locate"), { ok: false, canceled: true });
  t.V.seed("/b/other.enc", "x", DATA);
  t.E.dialog.next.push({ canceled: false, filePaths: ["/b/other.enc"] });
  assert.equal((await t.invoke("vault:locate")).code, "mismatch");
  const dir = tmp(), moved = path.join(dir, "moved.enc");
  t.V.vaults.set(moved, t.V.vaults.get(path.resolve("/a/home.enc")));
  t.E.dialog.next.push({ canceled: false, filePaths: [moved] });
  assert.deepEqual(await t.invoke("vault:locate"), { ok: true, file: moved });
  assert.equal(t.E.dialog.calls.at(-1)[1].defaultPath, "/a");
  fs.mkdirSync(path.join(dir, "moved files"));
  assert.deepEqual(await t.invoke("store:show"), { ok: true }, "the store name relocate returned is used");
  assert.deepEqual(t.E.shell.paths, [path.join(dir, "moved files")]);
  assert.equal((await t.invoke("vault:save", DATA)).ok, true);
});

test("exportBackup: folder dialog, progress, result; changePassword errors", async () => {
  const t = await loadMain();
  await t.unlock();
  assert.deepEqual(await t.invoke("vault:export-backup"), { ok: false, canceled: true });
  t.E.dialog.next.push({ canceled: false, filePaths: ["/backups"] });
  assert.deepEqual(await t.invoke("vault:export-backup"), { ok: true, folder: path.join("/backups", "RedactPad backup 2026-12-04") });
  assert.ok(t.E.dialog.calls.at(-1)[1].properties.includes("openDirectory"));
  assert.deepEqual(t.sent("app:progress"), [{ op: "export", done: 1, total: 1 }]);
  const w = await t.invoke("vault:change-password", "wrong", "new-password", DATA);
  assert.deepEqual(w, { ok: false, error: "Current password is incorrect.", code: "password" });
  assert.deepEqual(await t.invoke("vault:change-password", "pw-1234567", "new-password", DATA), { ok: true });
});

/* ---------- portable (F18) ---------- */
test("portableVaults: newest 8 vaults next to the exe, kinds from inspect, paths allowed", async () => {
  const dir = tmp();
  const now = Date.now() / 1000;
  const mk = (name, body, age) => { const p = path.join(dir, name); fs.writeFileSync(p, body); fs.utimesSync(p, now - age, now - age); return p; };
  for (let i = 0; i < 9; i++) mk(`v${i}.enc`, '{"v":3,"app":"RedactPad"}', 100 + i);
  mk("legacy.enc", '{"v":2,"kdf":{}}', 1);
  mk("shared.enc", '{"v":1,"app":"RedactPad","type":"card"}', 2);
  mk("junk.enc", "hello", 3);
  mk("v0.enc.1a2b3c4d.tmp", '{"v":3}', 0);
  mk("notes.txt", '{"v":3}', 0);
  const t = await loadMain({ env: { PORTABLE_EXECUTABLE_DIR: dir } });
  try {
    const list = await t.invoke("vault:portable");
    assert.equal(list.length, 8);
    assert.deepEqual(list.map(x => x.name), ["legacy.enc", "v0.enc", "v1.enc", "v2.enc", "v3.enc", "v4.enc", "v5.enc", "v6.enc"]);
    assert.equal(list[0].kind, "old"); assert.equal(list[1].kind, "vault");
    assert.equal(list[1].path, path.join(dir, "v0.enc")); assert.equal(typeof list[1].size, "number"); assert.equal(typeof list[1].mtime, "number");
    t.V.seed(list[1].path, "pw-1234567", DATA);
    assert.equal((await t.invoke("vault:open", list[1].path, "pw-1234567")).ok, true, "portable paths are handed out");
    assert.equal(await t.invoke("vault:exists", path.join(dir, "v8.enc")), false, "not listed => not allowed");
    t.E.dialog.next.push({ canceled: true });
    await t.invoke("vault:choose-new");
    assert.equal(t.E.dialog.calls.at(-1)[1].defaultPath, path.join(dir, "RedactPad-vault.enc"));
    await t.invoke("vault:choose-existing");
    assert.equal(t.E.dialog.calls.at(-1)[1].defaultPath, dir);
  } finally { t.restoreEnv(); }
  const u = await loadMain({ env: { PORTABLE_EXECUTABLE_DIR: null } });
  assert.deepEqual(await u.invoke("vault:portable"), []);
  u.restoreEnv();
});

/* ---------- misc ---------- */
test("protectWindow and version", async () => {
  const t = await loadMain();
  assert.equal(await t.invoke("window:protect", true), true);
  assert.equal(t.win.protection, true);
  assert.equal(await t.invoke("window:protect", false), false);
  assert.equal(t.win.protection, false);
  assert.equal(await t.invoke("app:version"), "2.0.0");
});

test("a new unlock replaces (and wipes) an old session", async () => {
  const t = await loadMain();
  await t.unlock("/a/one.enc");
  await t.unlock("/a/two.enc");
  assert.equal(t.V.wiped.length, 1);
  assert.equal((await t.invoke("vault:save", DATA)).ok, true);
  assert.deepEqual(t.V.vaults.get(path.resolve("/a/two.enc")).data, DATA);
  await t.invoke("vault:lock");
  assert.equal(t.V.wiped.length, 2);
});

test("GC runs through the queue 30 s after unlock and every 24 h; stops when locked", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const m = await loadMain();
  await m.unlock();
  const gcs = () => m.V.calls.filter(c => c === "start:gc").length;
  t.mock.timers.tick(29e3); await tick();
  assert.equal(gcs(), 0);
  t.mock.timers.tick(1e3); await tick(); await tick();
  assert.equal(gcs(), 1);
  t.mock.timers.tick(24 * 3600e3); await tick(); await tick();
  assert.equal(gcs(), 2);
  const lock = m.invoke("vault:lock");
  await tick(); await tick();
  t.mock.timers.tick(2000);
  assert.equal(await lock, true);
  t.mock.timers.tick(48 * 3600e3); await tick();
  assert.equal(gcs(), 2);
});

/* ---------- regressions (review of the 2.0 main process) ---------- */
test("lock: requests received before the deadline complete even when queued behind a slow operation; after vault:lock they fail", async () => {
  // a slow autosave, then the renderer's final save right after the sleep request
  let t = await loadMain();
  await t.unlock();
  t.V.delays.save = 2500;
  const autosave = t.invoke("vault:save", { boards: [{ id: "b", name: "autosave", cards: [] }] });
  await wait(50);
  t.E.powerMonitor.emit("suspend");
  await wait(20);
  t.V.delays.save = 0;
  const final = t.invoke("vault:save", { boards: [{ id: "b", name: "FINAL EDITS", cards: [] }] });
  assert.equal((await autosave).ok, true);
  assert.equal((await final).ok, true, "received before the deadline");
  assert.equal([...t.V.vaults.values()][0].data.boards[0].name, "FINAL EDITS");
  assert.deepEqual(t.sent("app:locked"), ["sleep"]);
  assert.equal(t.V.wiped.length, 1);
  assert.equal((await t.invoke("vault:save", DATA)).code, "locked");
  // a slow attachment store; the final save and vault:lock arrive while it runs; a save after vault:lock fails
  t = await loadMain();
  await t.unlock();
  t.V.delays.storeAttachment = 2600;
  const store = t.invoke("att:store", "big.bin", "application/octet-stream", new Uint8Array(10));
  await wait(100);
  t.E.powerMonitor.emit("suspend");
  await wait(10);
  const final2 = t.invoke("vault:save", { boards: [{ id: "b", name: "FINAL 2", cards: [] }] });
  const lock = t.invoke("vault:lock");
  const late = t.invoke("vault:save", DATA);
  assert.equal((await late).code, "locked", "received after vault:lock");
  assert.equal(await lock, true);
  assert.equal((await store).ok, true);
  assert.equal((await final2).ok, true);
  assert.equal([...t.V.vaults.values()][0].data.boards[0].name, "FINAL 2");
  assert.deepEqual(t.V.calls.slice(-5), ["start:storeAttachment", "end:storeAttachment", "start:save", "end:save", "wipe"]);
  assert.deepEqual(t.sent("app:locked"), [], "vault:lock arrived in time");
});

test("lock: sleep, lock screen or panic during vault:open / vault:create cancels the unlock and wipes the new state", async () => {
  for (const ev of ["suspend", "lock-screen"]) {
    const t = await loadMain();
    t.V.seed("/vaults/home.enc", "pw-1234567", DATA);
    await t.choose("/vaults/home.enc");
    t.V.delays.open = 300;
    const p = t.invoke("vault:open", "/vaults/home.enc", "pw-1234567");
    await wait(50);
    t.E.powerMonitor.emit(ev);
    assert.deepEqual(await p, { ok: false, code: "locked", error: "Vault is locked." }, ev);
    assert.equal(t.V.wiped.length, 1); assert.ok(t.V.wiped[0].key.every(b => b === 0));
    assert.equal((await t.invoke("vault:save", DATA)).code, "locked");
    // the next unlock works normally
    assert.equal((await t.invoke("vault:open", "/vaults/home.enc", "pw-1234567")).ok, true);
  }
  // create, interrupted by the panic hotkey of a session that was still open when create was requested
  const t = await loadMain();
  await t.unlock();
  await t.invoke("lock:options", { lockOnSleep: true, panicKey: "CommandOrControl+Shift+F12" });
  t.E.dialog.next.push({ canceled: false, filePath: "/vaults/new.enc" });
  const file = await t.invoke("vault:choose-new");
  t.V.delays.save = 200; t.V.delays.create = 200;
  const save = t.invoke("vault:save", DATA);
  const c = t.invoke("vault:create", file, "pw-1234567", DATA);
  await wait(50);
  t.E.globalShortcut.press("CommandOrControl+Shift+F12");
  assert.equal((await save).ok, true);
  assert.deepEqual(await c, { ok: false, code: "locked", error: "Vault is locked." });
  assert.equal(t.V.wiped.length, 2, "old session and the new state");
  assert.equal((await t.invoke("vault:save", DATA)).code, "locked");
  // a wrong password still reports the password error
  const u = await loadMain();
  u.V.seed("/vaults/home.enc", "pw-1234567", DATA);
  await u.choose("/vaults/home.enc");
  u.V.delays.open = 100;
  const bad = u.invoke("vault:open", "/vaults/home.enc", "wrong-password");
  u.E.powerMonitor.emit("suspend");
  assert.equal((await bad).code, "password");
});

test("pickFiles: a file that fails to store is skipped; files already stored are still returned", async () => {
  const dir = tmp(), a = path.join(dir, "a.txt"), b = path.join(dir, "b.txt"), c = path.join(dir, "c.txt");
  for (const f of [a, b, c]) fs.writeFileSync(f, "x");
  const t = await loadMain();
  await t.unlock();
  const orig = t.V.storeAttachment;
  let n = 0;
  t.V.storeAttachment = async (...args) => { if (++n === 2) throw new t.V.VaultError("disk-full", "The disk is full."); return orig(...args); };
  t.E.dialog.next.push({ canceled: false, filePaths: [a, b, c] });
  const r = await t.invoke("att:pick");
  assert.equal(r.ok, true);
  assert.deepEqual(r.files.map(f => f.name), ["a.txt", "c.txt"]);
  assert.deepEqual(r.skipped, [{ name: "b.txt", reason: "unreadable" }]);
  // locked midway: what was stored is returned with the locked answer
  n = 0;
  t.V.storeAttachment = async (...args) => { if (++n === 2) t.invoke("vault:lock"); return orig(...args); };
  t.E.dialog.next.push({ canceled: false, filePaths: [a, b, c] });
  const l = await t.invoke("att:pick");
  assert.equal(l.code, "locked");
  assert.ok(Array.isArray(l.files) && Array.isArray(l.skipped));
  assert.equal(l.files.length, 2, "the first two were received before the lock");
});

test("lock: the deadline stops a long export at a safe point and wipes; GC gets the same cancellation", async () => {
  const t = await loadMain();
  await t.unlock();
  t.V.delays.exportBackup = 8000;
  t.E.dialog.next.push({ canceled: false, filePaths: ["/tmp"] });
  const ex = t.invoke("vault:export-backup");
  await wait(100);
  t.E.powerMonitor.emit("suspend");
  await until(() => t.V.wiped.length === 1, 3000);
  assert.deepEqual(t.sent("app:locked"), ["sleep"]);
  assert.deepEqual(await ex, { ok: false, error: "The vault is locked.", code: "locked" });
  assert.ok(t.V.calls.includes("cancel:exportBackup"));
  assert.ok(t.V.wiped[0].key.every(b => b === 0));
});

test("GC is told when the session has ended", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const m = await loadMain();
  await m.unlock();
  t.mock.timers.tick(30e3); await tick(); await tick();
  assert.equal(typeof m.V.gcOpts.cancelled, "function");
  assert.equal(m.V.gcOpts.cancelled(), false);
  const lock = m.invoke("vault:lock");
  await tick(); await tick();
  t.mock.timers.tick(2000);
  assert.equal(await lock, true);
  assert.equal(m.V.gcOpts.cancelled(), true);
});

/* ---------- a lock while a native Save dialog is open (real-app finding E1) ---------- */
// The dialog stays open until the test answers it; meanwhile the renderer locks (panic, sleep, idle answer with vault:lock).
const heldDialog = t => { let answer; t.E.dialog.next.push(new Promise(r => { answer = r; })); return v => answer(v); };
const DIALOG_CASES = [
  ["att:save", async t => [(await t.invoke("att:store", "s.txt", "text/plain", new Uint8Array([83, 69, 67]))).att.id, "s.txt"], "s.txt"],
  ["export:card", async () => [{ format: "md", name: "Card", content: "NOTE PLAINTEXT" }], "card.md"],
  ["export:card", async () => [{ format: "pdf", name: "Card", content: "<p>NOTE PLAINTEXT</p>" }], "card.pdf"],
  ["file:save", async () => ["legacy.txt", Buffer.from("PLAIN").toString("base64")], "legacy.txt"],
  ["share:export", async () => [{ title: "Card", body: "x" }, "long-share-password"], "card.rpshare"]
];
const LOCKED_ANSWER = ch => ch === "file:save" ? false : { ok: false, code: "locked", error: "Vault is locked." };

test("dialogs: a lock while the Save dialog is open writes nothing afterwards (attachment, Markdown, PDF, legacy file, share)", async () => {
  for (const [ch, argsOf, name] of DIALOG_CASES) {
    const dir = tmp(), target = path.join(dir, name);
    const t = await loadMain();
    await t.unlock();
    const args = await argsOf(t);
    t.V.calls.length = 0;
    const answer = heldDialog(t);
    const p = t.invoke(ch, ...args);
    await wait(20);
    t.E.powerMonitor.emit("suspend"); // the renderer answers the request with vault:lock
    assert.equal(await t.invoke("vault:lock"), true);
    assert.equal(t.V.wiped.length, 1, ch + ": session wiped while the dialog is open");
    answer({ canceled: false, filePath: target });
    assert.deepEqual(await p, LOCKED_ANSWER(ch), ch + " " + name);
    assert.ok(!fs.existsSync(target), ch + ": nothing written after the lock");
    assert.ok(!t.V.calls.includes("start:readAttachment"), ch + ": no attachment decrypted after the lock");
  }
});

test("dialogs: lock and unlock again while the Save dialog is open still answers 'locked'", async () => {
  for (const [ch, argsOf, name] of DIALOG_CASES) {
    const dir = tmp(), target = path.join(dir, name);
    const t = await loadMain();
    await t.unlock();
    const args = await argsOf(t);
    const answer = heldDialog(t);
    const p = t.invoke(ch, ...args);
    await wait(20);
    await t.invoke("vault:lock");
    assert.equal((await t.invoke("vault:open", "/vaults/home.enc", "pw-1234567")).ok, true);
    answer({ canceled: false, filePath: target });
    assert.deepEqual(await p, LOCKED_ANSWER(ch), ch + " " + name);
    assert.ok(!fs.existsSync(target), ch + ": nothing written for the old session");
  }
});

test("dialogs: lock deadline (renderer never answers) while the Save dialog is open writes nothing", async () => {
  const dir = tmp(), target = path.join(dir, "s.txt");
  const t = await loadMain();
  await t.unlock();
  const id = (await t.invoke("att:store", "s.txt", "text/plain", new Uint8Array([1, 2, 3]))).att.id;
  const answer = heldDialog(t);
  const p = t.invoke("att:save", id, "s.txt");
  await wait(20);
  t.E.powerMonitor.emit("suspend");
  await until(() => t.V.wiped.length === 1, 3000);
  assert.deepEqual(t.sent("app:locked"), ["sleep"]);
  answer({ canceled: false, filePath: target });
  assert.equal((await p).code, "locked");
  assert.ok(!fs.existsSync(target));
});

test("att:save decrypts the attachment only after the dialog closes, and zeroes it after writing", async () => {
  const dir = tmp(), target = path.join(dir, "a.bin");
  const t = await loadMain();
  await t.unlock();
  const id = (await t.invoke("att:store", "a.bin", "", new Uint8Array([7, 7, 7]))).att.id;
  const orig = t.V.readAttachment;
  let returned = null;
  t.V.readAttachment = async (...a) => (returned = await orig(...a));
  t.V.calls.length = 0;
  const answer = heldDialog(t);
  const p = t.invoke("att:save", id, "a.bin");
  await wait(20);
  assert.ok(!t.V.calls.includes("start:readAttachment"), "not decrypted while the dialog is open");
  answer({ canceled: false, filePath: target });
  assert.deepEqual(await p, { ok: true, file: target });
  assert.deepEqual([...fs.readFileSync(target)], [7, 7, 7]);
  assert.ok(returned && returned.every(b => b === 0), "plaintext buffer zeroed");
  // canceled: nothing decrypted at all
  t.V.calls.length = 0;
  assert.equal((await t.invoke("att:save", id, "a.bin")).canceled, true);
  assert.ok(!t.V.calls.includes("start:readAttachment"));
});

/* ---------- vault file deleted while unlocked (real-app finding E2) ---------- */
test("save: 'missing-file' (vault file gone, folder there) passes through with its sentence; force reaches the vault", async () => {
  const t = await loadMain();
  await t.unlock();
  t.V.fail.save = { code: "missing-file", message: "The vault file was deleted or moved." };
  assert.deepEqual(await t.invoke("vault:save", DATA), { ok: false, error: "The vault file was deleted or moved.", code: "missing-file" });
  const orig = t.V.save;
  let opts = null;
  t.V.save = async (s, d, o) => { opts = o; return orig(s, d, o); };
  assert.equal((await t.invoke("vault:save", DATA, { force: true })).ok, true);
  assert.equal(opts.force, true);
});

/* ---------- a lock request during unlock (real-app finding E4) ---------- */
test("lock: a lock request during vault:open is sent to the renderer (it shows why the unlock stopped)", async () => {
  const t = await loadMain();
  t.V.seed("/vaults/home.enc", "pw-1234567", DATA);
  await t.choose("/vaults/home.enc");
  t.V.delays.open = 200;
  const p = t.invoke("vault:open", "/vaults/home.enc", "pw-1234567");
  await wait(30);
  t.E.powerMonitor.emit("suspend");
  assert.equal((await p).code, "locked");
  assert.deepEqual(t.sent("app:lock-request"), ["sleep"]);
  assert.deepEqual(t.sent("app:locked"), []);
  // no unlock in flight and no session: still nothing is sent
  t.E.powerMonitor.emit("lock-screen");
  assert.deepEqual(t.sent("app:lock-request"), ["sleep"]);
});
