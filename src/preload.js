const { contextBridge, ipcRenderer } = require("electron");

/* The whole bridge (spec section 2). Every call resolves (never rejects); listeners get only the payload
   (never the IPC event) and return an unsubscribe function. */
// `fallback` is what a call resolves to if the invoke itself fails: a value, or a function making a fresh object.
const FAIL = (extra = {}) => () => ({ ok: false, error: "Something went wrong. Try again.", ...extra });
const call = (ch, fallback, ...a) => ipcRenderer.invoke(ch, ...a).catch(() => (typeof fallback === "function" ? fallback() : fallback));
const listen = ch => cb => {
  if (typeof cb !== "function") return () => {};
  const fn = (_event, payload) => cb(payload);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld("atlas", {
  chooseVault: wantExisting => call(wantExisting ? "vault:choose-existing" : "vault:choose-new", null),
  vaultExists: file => call("vault:exists", false, file),
  portableVaults: () => call("vault:portable", () => []),
  createVault: (file, password, data) => call("vault:create", FAIL(), file, password, data),
  openVault: (file, password, opts) => call("vault:open", FAIL(), file, password, opts),
  saveVault: (data, opts) => call("vault:save", FAIL(), data, opts),
  locateVault: () => call("vault:locate", FAIL()),
  changePassword: (oldPw, newPw, data) => call("vault:change-password", FAIL(), oldPw, newPw, data),
  exportBackup: () => call("vault:export-backup", FAIL()),
  listBackups: () => call("backup:list", FAIL({ backups: [] })),
  restoreBackup: (name, password) => call("backup:restore", FAIL(), name, password),
  showBackups: () => call("backup:show", FAIL()),
  showStore: () => call("store:show", FAIL()),
  lockVault: () => call("vault:lock", false),
  lockCovered: () => { ipcRenderer.send("app:lock-covered"); },
  pickFiles: () => call("att:pick", FAIL({ files: [], skipped: [] })),
  storeAttachment: (name, mime, bytes) => call("att:store", FAIL(), name, mime, bytes),
  readAttachment: id => call("att:read", FAIL(), id),
  saveAttachment: (id, name) => call("att:save", FAIL(), id, name),
  saveFile: (name, base64) => call("file:save", false, name, base64),
  importReadFiles: kind => call("import:read", FAIL({ files: [], skipped: [] }), kind),
  exportCard: opts => call("export:card", FAIL(), opts),
  exportShare: (card, password) => call("share:export", FAIL(), card, password),
  pickShareFile: () => call("share:pick", FAIL()),
  openShare: (file, password) => call("share:open", FAIL(), file, password),
  setLockOptions: opts => call("lock:options", FAIL({ panicKey: "" }), opts),
  onLockRequest: listen("app:lock-request"),
  onLocked: listen("app:locked"),
  onProgress: listen("app:progress"),
  openLink: url => call("link:open", false, url),
  copyText: (text, clearAfterSec) => call("clipboard:copy", false, text, clearAfterSec),
  protectWindow: on => call("window:protect", false, on),
  version: () => call("app:version", ""),
  openSite: () => call("app:open-site", false)
});
