// Minimal recording stand-in for the parts of `electron` that src/main.js and src/preload.js use.
const { EventEmitter } = require("events");

function createFakeElectron() {
  const E = { log: [] };
  const rec = (...a) => E.log.push(a);

  /* app */
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: false, singleLock: true, quitCalls: 0,
    requestSingleInstanceLock: () => app.singleLock,
    quit: () => { app.quitCalls++; rec("app.quit"); },
    whenReady: () => Promise.resolve(),
    getVersion: () => "2.0.0"
  });

  /* web contents + windows */
  class WebContents extends EventEmitter {
    constructor(win) { super(); this.win = win; this.sent = []; this.destroyed = false; this.openHandler = null; }
    send(ch, payload) { if (this.destroyed) throw new Error("destroyed"); this.sent.push([ch, payload]); }
    setWindowOpenHandler(fn) { this.openHandler = fn; (this.openHandlers ||= []).push(fn); }
    isDestroyed() { return this.destroyed; }
    async loadURL(url) {
      this.url = url;
      const ses = this.win.opts.webPreferences?.session;
      if (ses && ses.handlers.has(url.split(":")[0])) {
        const blocked = ses.beforeRequest ? await new Promise(r => ses.beforeRequest({ url }, x => r(x.cancel))) : false;
        if (blocked) throw new Error("blocked");
        const res = await ses.handlers.get(url.split(":")[0])({ url });
        this.loaded = { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() };
      }
    }
    async printToPDF(opts) { this.printOpts = opts; return Buffer.from("%PDF-fake " + (this.loaded?.body.length ?? 0)); }
  }
  class BrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts; this.destroyed = false; this.minimized = 0; this.protection = null;
      this.webContents = new WebContents(this);
      BrowserWindow.all.push(this);
      app.emit("web-contents-created", {}, this.webContents);
    }
    removeMenu() {}
    loadFile(f) { this.file = f; }
    loadURL(u) { return this.webContents.loadURL(u); }
    show() {}
    focus() {}
    restore() {}
    isMinimized() { return this.minimized > 0; }
    minimize() { this.minimized++; rec("win.minimize"); }
    setContentProtection(on) { this.protection = on; }
    isDestroyed() { return this.destroyed; }
    close() {
      if (this.destroyed) return;
      let prevented = false;
      this.emit("close", { preventDefault: () => { prevented = true; } });
      rec("win.close", prevented ? "prevented" : "closed");
      if (!prevented) this.destroy();
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true; this.webContents.destroyed = true;
      this.emit("closed");
      if (!BrowserWindow.all.some(w => !w.destroyed)) app.emit("window-all-closed");
    }
  }
  BrowserWindow.all = [];

  /* ipc */
  const ipcMain = {
    handlers: new Map(), listeners: new Map(),
    handle(ch, fn) { if (this.handlers.has(ch)) throw new Error("second handler for " + ch); this.handlers.set(ch, fn); },
    on(ch, fn) { if (this.listeners.has(ch)) throw new Error("second listener for " + ch); this.listeners.set(ch, fn); }
  };

  /* dialogs: tests push scripted results; calls are recorded */
  const dialog = {
    next: [], calls: [],
    async showOpenDialog(_w, opts) { this.calls.push(["open", opts]); return this.next.shift() || { canceled: true, filePaths: [] }; },
    async showSaveDialog(_w, opts) { this.calls.push(["save", opts]); return this.next.shift() || { canceled: true }; }
  };

  const clipboard = { text: "", cleared: 0, readText() { return this.text; }, writeText(t) { this.text = t; }, clear() { this.text = ""; this.cleared++; } };
  const shell = { opened: [], paths: [], async openExternal(u) { this.opened.push(u); }, async openPath(p) { this.paths.push(p); return ""; } };
  const powerMonitor = new EventEmitter();
  const globalShortcut = {
    taken: new Set(), registered: new Map(),
    register(k, cb) { if (this.taken.has(k)) return false; this.registered.set(k, cb); return true; },
    unregister(k) { this.registered.delete(k); },
    unregisterAll() { this.registered.clear(); },
    press(k) { this.registered.get(k)?.(); }
  };

  /* sessions */
  class Session {
    constructor(name) {
      this.name = name; this.calls = []; this.handlers = new Map(); this.beforeRequest = null; this.permReq = null; this.permCheck = null;
      const self = this;
      this.webRequest = { onBeforeRequest(fn) { self.calls.push("onBeforeRequest"); self.beforeRequest = fn; } };
      this.protocol = {
        handle(s, fn) { self.calls.push("protocol.handle:" + s); self.handlers.set(s, fn); },
        unhandle(s) { self.calls.push("protocol.unhandle:" + s); self.handlers.delete(s); }
      };
    }
    setPermissionRequestHandler(fn) { this.calls.push("setPermissionRequestHandler"); this.permReq = fn; }
    setPermissionCheckHandler(fn) { this.calls.push("setPermissionCheckHandler"); this.permCheck = fn; }
    async clearStorageData() { this.calls.push("clearStorageData"); }
  }
  const session = { defaultSession: new Session("default"), partitions: [], fromPartition(name) { const s = new Session(name); this.partitions.push(s); return s; } };

  /* renderer side (preload) */
  const ipcRenderer = Object.assign(new EventEmitter(), {
    invoked: [], sentMain: [], result: undefined,
    invoke(ch, ...a) { this.invoked.push([ch, a]); return this.result instanceof Error ? Promise.reject(this.result) : Promise.resolve(this.result); },
    send(ch, ...a) { this.sentMain.push([ch, a]); }
  });
  const contextBridge = { exposed: {}, exposeInMainWorld(k, v) { this.exposed[k] = v; } };

  return Object.assign(E, { app, BrowserWindow, ipcMain, dialog, clipboard, shell, powerMonitor, globalShortcut, session, ipcRenderer, contextBridge });
}

module.exports = { createFakeElectron };
