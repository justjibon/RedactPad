// Bridge contract (spec section 2): preload names/channels vs main.js handlers, checked without Electron.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { loadPreload } = require("./main-harness");

const SRC = path.resolve(__dirname, "../src");
const preloadText = fs.readFileSync(path.join(SRC, "preload.js"), "utf8");
const mainText = fs.readFileSync(path.join(SRC, "main.js"), "utf8");

// name -> [channel, kind] exactly as in spec section 2 (chooseVault uses two channels).
const BRIDGE = {
  chooseVault: ["vault:choose-existing|vault:choose-new", "invoke"],
  vaultExists: ["vault:exists", "invoke"],
  portableVaults: ["vault:portable", "invoke"],
  createVault: ["vault:create", "invoke"],
  openVault: ["vault:open", "invoke"],
  saveVault: ["vault:save", "invoke"],
  locateVault: ["vault:locate", "invoke"],
  changePassword: ["vault:change-password", "invoke"],
  exportBackup: ["vault:export-backup", "invoke"],
  listBackups: ["backup:list", "invoke"],
  restoreBackup: ["backup:restore", "invoke"],
  showBackups: ["backup:show", "invoke"],
  showStore: ["store:show", "invoke"],
  lockVault: ["vault:lock", "invoke"],
  lockCovered: ["app:lock-covered", "send"],
  pickFiles: ["att:pick", "invoke"],
  storeAttachment: ["att:store", "invoke"],
  readAttachment: ["att:read", "invoke"],
  saveAttachment: ["att:save", "invoke"],
  saveFile: ["file:save", "invoke"],
  importReadFiles: ["import:read", "invoke"],
  exportCard: ["export:card", "invoke"],
  exportShare: ["share:export", "invoke"],
  pickShareFile: ["share:pick", "invoke"],
  openShare: ["share:open", "invoke"],
  setLockOptions: ["lock:options", "invoke"],
  onLockRequest: ["app:lock-request", "listen"],
  onLocked: ["app:locked", "listen"],
  onProgress: ["app:progress", "listen"],
  openLink: ["link:open", "invoke"],
  copyText: ["clipboard:copy", "invoke"],
  protectWindow: ["window:protect", "invoke"],
  version: ["app:version", "invoke"],
  openSite: ["app:open-site", "invoke"]
};
const toMain = Object.values(BRIDGE).filter(([, k]) => k !== "listen").flatMap(([c]) => c.split("|"));
const toRenderer = Object.values(BRIDGE).filter(([, k]) => k === "listen").map(([c]) => c);
const CHANNEL = /"([a-z]+:[a-z]+(?:-[a-z]+)*)"/g;

test("main.js registers exactly one ipcMain handler per renderer->main channel, and nothing else", () => {
  const regs = [...mainText.matchAll(/ipcMain\.(handle|on)\(\s*"([^"]+)"/g)].map(m => [m[2], m[1]]);
  const names = regs.map(([c]) => c);
  assert.equal(new Set(names).size, names.length, "duplicate registrations: " + names.filter((c, i) => names.indexOf(c) !== i));
  assert.deepEqual([...names].sort(), [...toMain].sort());
  for (const [c, kind] of regs) assert.equal(kind, c === "app:lock-covered" ? "on" : "handle", c);
  assert.doesNotMatch(mainText, /ipcMain\.(handleOnce|once)\(/);
});

test("preload.js uses exactly the section-2 channels; main.js sends the main->renderer ones", () => {
  const used = new Set([...preloadText.matchAll(CHANNEL)].map(m => m[1]));
  assert.deepEqual([...used].sort(), [...toMain, ...toRenderer].sort());
  for (const c of toRenderer) {
    assert.match(preloadText, new RegExp(`listen\\("${c}"\\)`), c);
    assert.match(mainText, new RegExp(`send\\("${c}"`), "main sends " + c);
  }
  for (const c of toMain) if (c !== "app:lock-covered") assert.match(preloadText, new RegExp(`call\\("${c}"|"${c}"`), c);
});

test("window.atlas exposes exactly the section-2 names, each wired to its channel", async () => {
  const { E, atlas } = loadPreload();
  assert.deepEqual(Object.keys(E.contextBridge.exposed), ["atlas"]);
  assert.deepEqual(Object.keys(atlas).sort(), Object.keys(BRIDGE).sort());
  const r = E.ipcRenderer;
  for (const [name, [channel, kind]] of Object.entries(BRIDGE)) {
    r.invoked.length = 0; r.sentMain.length = 0;
    if (kind === "listen") continue;
    if (name === "chooseVault") {
      await atlas.chooseVault(true); await atlas.chooseVault(false);
      assert.deepEqual(r.invoked.map(([c]) => c), channel.split("|"));
      continue;
    }
    const ret = atlas[name]("a1", "a2", "a3");
    if (kind === "send") { assert.equal(ret, undefined); assert.deepEqual(r.sentMain, [[channel, []]]); assert.equal(r.invoked.length, 0); continue; }
    assert.ok(ret instanceof Promise, name);
    await ret;
    assert.equal(r.invoked.length, 1, name); assert.equal(r.invoked[0][0], channel, name);
  }
});

test("arguments pass through unchanged (no extras), and calls never reject", async () => {
  const { E, atlas } = loadPreload();
  const r = E.ipcRenderer;
  const bytes = new Uint8Array([1, 2]);
  await atlas.storeAttachment("n", "image/png", bytes);
  await atlas.openVault("/f.enc", "pw", { upgrade: true });
  await atlas.saveVault({ boards: [] }, { force: true });
  await atlas.restoreBackup("b.enc");
  await atlas.exportCard({ format: "md", name: "a", content: "x" });
  assert.deepEqual(r.invoked.map(([c, a]) => [c, a.length]), [["att:store", 3], ["vault:open", 3], ["vault:save", 2], ["backup:restore", 2], ["export:card", 1]]);
  assert.equal(r.invoked[0][1][2], bytes);
  r.result = new Error("no handler");
  assert.deepEqual(await atlas.saveVault({ boards: [] }), { ok: false, error: "Something went wrong. Try again." });
  assert.equal(await atlas.chooseVault(true), null);
  assert.equal(await atlas.vaultExists("/x"), false);
  assert.deepEqual(await atlas.portableVaults(), []);
  assert.equal(await atlas.openLink("https://x.com"), false);
  assert.deepEqual((await atlas.pickFiles()).files, []);
  assert.deepEqual((await atlas.listBackups()).backups, []);
  const a = await atlas.importReadFiles("csv"); a.files.push(1);
  assert.deepEqual((await atlas.importReadFiles("csv")).files, [], "fallback objects are fresh copies");
});

test("listeners pass only the payload and return a working unsubscribe", () => {
  const { E, atlas } = loadPreload();
  const r = E.ipcRenderer;
  for (const [name, channel] of [["onLockRequest", "app:lock-request"], ["onLocked", "app:locked"], ["onProgress", "app:progress"]]) {
    const got = [];
    const off = atlas[name]((...args) => got.push(args));
    assert.equal(typeof off, "function");
    const event = { sender: "IPC event with internals" };
    r.emit(channel, event, { op: "x", done: 1, total: 2 });
    assert.deepEqual(got, [[{ op: "x", done: 1, total: 2 }]], name);
    off();
    r.emit(channel, event, "again");
    assert.equal(got.length, 1, name + " unsubscribed");
    assert.equal(r.listenerCount(channel), 0);
    assert.equal(typeof atlas[name]("not a function"), "function");
  }
});

test("every vault.js function main.js uses exists in src/vault.js (after the M1 merge)", t => {
  const used = [...new Set([...mainText.matchAll(/\bvault\.(\w+)\(/g)].map(m => m[1]))].sort();
  assert.ok(used.length > 10);
  const file = path.join(SRC, "vault.js");
  if (!fs.existsSync(file)) return t.skip("src/vault.js not merged yet; main.js uses: " + used.join(", "));
  const vault = require(file);
  for (const name of used) assert.equal(typeof vault[name], "function", "vault." + name);
});
