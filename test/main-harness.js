// Loads a fresh copy of src/main.js with a fake `electron` and a fake `./vault.js` (Module._load hook).
const Module = require("module");
const path = require("path");
const { createFakeElectron } = require("./fake-electron");
const { createFakeVault } = require("./fake-vault");

const MAIN = path.resolve(__dirname, "../src/main.js");
const PRELOAD = path.resolve(__dirname, "../src/preload.js");
let current = null;
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (current && request === "electron") return current.E;
  if (current && request === "./vault.js" && parent && parent.filename === MAIN) return current.V;
  return origLoad.apply(this, arguments);
};

const tick = () => new Promise(r => setImmediate(r));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function loadMain({ env = {}, packaged = false, vault } = {}) {
  const E = createFakeElectron();
  const V = vault || createFakeVault();
  E.app.isPackaged = packaged;
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v == null) delete process.env[k]; else process.env[k] = v; }
  current = { E, V };
  delete require.cache[MAIN];
  try { require(MAIN); } finally { current = null; }
  await tick(); await tick();
  const win = E.BrowserWindow.all[0];
  const ev = (sender = win.webContents) => ({ sender });
  const t = {
    E, V, win,
    restoreEnv() { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } },
    invoke: (ch, ...args) => {
      const fn = E.ipcMain.handlers.get(ch);
      if (!fn) throw new Error("no handler for " + ch);
      return fn(ev(), ...args);
    },
    invokeFrom: (sender, ch, ...args) => E.ipcMain.handlers.get(ch)({ sender }, ...args),
    emit: (ch, ...args) => E.ipcMain.listeners.get(ch)(ev(), ...args),
    sent: ch => win.webContents.sent.filter(([c]) => c === ch).map(([, p]) => p),
    // Hands a path out through the open dialog, as the real flow does.
    async choose(file) { E.dialog.next.push({ canceled: false, filePaths: [file] }); return t.invoke("vault:choose-existing"); },
    async unlock(file = "/vaults/home.enc", password = "pw-1234567", data = { boards: [] }) {
      V.seed(file, password, data);
      await t.choose(file);
      const r = await t.invoke("vault:open", file, password);
      if (!r.ok) throw new Error("unlock failed: " + r.error);
      return r;
    }
  };
  return t;
}

function loadPreload() {
  const E = createFakeElectron();
  current = { E, V: null };
  delete require.cache[PRELOAD];
  try { require(PRELOAD); } finally { current = null; }
  return { E, atlas: E.contextBridge.exposed.atlas };
}

module.exports = { loadMain, loadPreload, tick, wait, MAIN, PRELOAD };
