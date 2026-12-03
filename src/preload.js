const { contextBridge, ipcRenderer } = require("electron");
const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld("atlas", {
  chooseVault: wantExisting => call(wantExisting ? "vault:choose-existing" : "vault:choose-new"),
  vaultExists: file => call("vault:exists", file),
  createVault: (file, password, data) => call("vault:create", file, password, data),
  openVault: (file, password) => call("vault:open", file, password),
  saveVault: data => call("vault:save", data),
  changePassword: (oldPw, newPw, data) => call("vault:change-password", oldPw, newPw, data),
  exportBackup: () => call("vault:export-backup"),
  lockVault: () => call("vault:lock"),
  pickFiles: () => call("file:read"),
  saveFile: (name, data) => call("file:save", name, data),
  copyText: (text, clearAfterSec) => call("clipboard:copy", text, clearAfterSec),
  protectWindow: on => call("window:protect", on),
  version: () => call("app:version"),
  openSite: () => call("app:open-site")
});
