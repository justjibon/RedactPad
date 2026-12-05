/* RedactPad 2.0 renderer core. Feature files in features/ share these globals; boot.js starts the app. */
const $ = s => document.querySelector(s);
const MAC = /Mac/i.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl";

const COLORS = [["Black", "#000000"], ["Red", "#FF0000"], ["Green", "#00FF00"], ["Yellow", "#FFFF00"], ["Gray 50", "#808080"], ["Sky blue", "#56B4E9"], ["Orange", "#E69F00"], ["White", "#FFFFFF"], ["Purple", "#6652b5"]];
const BOARD_COLORS = ["#d7a15f", "#7fa5d9", "#6652b5", "#4fb286", "#e57c84", "#b58ad9", "#e6c34a", "#6fb7c9"];
const DEFAULT_SETTINGS = {
  theme: "system", autoLockMin: 5, lockOnMinimize: true, privacy: false, blurOnBlur: false, protect: false, clipClear: 20, sort: "manual",
  lockOnSleep: true, panicKey: "", totp: false, formatted: true, dueSoonDays: 30,
  dueToastDay: "",       // "YYYY-MM-DD": last day the due-soon toast was shown
  attachInfoSeen: false  // the one-time "attachments live in a folder next to your vault" dialog was shown
};
const PANIC_KEYS = ["", "CommandOrControl+Shift+F12", "CommandOrControl+Shift+F9"];
const DUE_SOON_CHOICES = [7, 14, 30, 60];
// Card templates (spec section 1). The icon also marks the card's tile; templateFields() makes the fields of a new card.
const TEMPLATES = {
  login: { label: "Login", icon: "key", color: "#56B4E9", fields: [
    { key: "username", label: "Username", type: "text" }, { key: "password", label: "Password", type: "password" },
    { key: "url", label: "Website", type: "url" }, { key: "totp", label: "2FA secret", type: "totp", needsTotp: true }] },
  card: { label: "Bank card", icon: "creditCard", color: "#E69F00", fields: [
    { key: "holder", label: "Name on card", type: "text" }, { key: "cardnumber", label: "Card number", type: "secret" },
    { key: "expiry", label: "Expiry", type: "month" }, { key: "cvv", label: "CVV", type: "secret" },
    { key: "pin", label: "PIN", type: "secret" }, { key: "bank", label: "Bank", type: "text" }] },
  wifi: { label: "Wi-Fi", icon: "wifi", color: "#808080", fields: [
    { key: "ssid", label: "Network name", type: "text" }, { key: "password", label: "Password", type: "password" },
    { key: "security", label: "Security", type: "text", placeholder: "WPA2 / WPA3" }] },
  id: { label: "ID / passport", icon: "idCard", color: "#FFFF00", fields: [
    { key: "fullname", label: "Full name", type: "text" }, { key: "docnumber", label: "Document number", type: "secret" },
    { key: "country", label: "Issuing country", type: "text" }, { key: "issued", label: "Issued", type: "date" },
    { key: "expires", label: "Expires", type: "date" }] },
  license: { label: "License key", icon: "ticket", color: "#6652b5", fields: [
    { key: "product", label: "Product", type: "text" }, { key: "licensekey", label: "License key", type: "secret" },
    { key: "email", label: "Registered email", type: "email" }, { key: "purchased", label: "Purchased", type: "date" },
    { key: "order", label: "Order number", type: "text" }] }
};
// Fresh, empty fields for template t (new ids, changed 0); 2FA fields only when TOTP is on.
const templateFields = (t, { totp = false } = {}) => (Object.hasOwn(TEMPLATES, t || "") ? TEMPLATES[t].fields : [])
  .filter(f => totp || !f.needsTotp).map(f => ({ id: uid(), key: f.key, label: f.label, value: "", type: f.type, changed: 0 }));
const FIELD_TYPES = ["text", "secret", "password", "url", "email", "date", "month", "number", "totp", "section"]; // "section" = a title row that groups the fields after it (e.g. Account 2)
const isSecretField = f => f.type === "secret" || f.type === "password" || f.type === "totp"; // never searched, shown or exported by default
const MAX_ATTACH = 25 * 1048576;

let vaultPath = "", data = null, boardId = "", editing = null, search = "";
let view = { type: "board" }; // what the main area shows: {type:"board"} (the board in boardId) | {type:"smart", id} | {type:"tag", tag}
let lastActive = Date.now(), lastSaved = null, activeEditor = null, dragId = null;
let storeName = "", missingAtts = new Set(); // the vault's companion folder ("X files") and attachment ids main couldn't find
// Session guard: epoch changes on every lock and unlock. Code that awaits a bridge call or a timer and then touches `data`
// captures `const e = epoch` first and stops when !live(e). Timers/listeners outside a card panel register a cleanup with onLock(fn).
let epoch = 0;
const live = e => e === epoch && !!data;
const lockCallbacks = new Set();
const onLock = fn => { lockCallbacks.add(fn); return () => lockCallbacks.delete(fn); };
function runLockCallbacks() { const all = [...lockCallbacks]; lockCallbacks.clear(); all.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

/* ---------- utils ---------- */
const uid = () => crypto.randomUUID();
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const blank = () => ({ id: uid(), title: "", body: "", color: "#6652b5", pinned: false, attachments: [], created: Date.now(), updated: Date.now(), template: "", fields: [], tags: [], due: "", history: [], section: "" });
const newBoard = (name, extra = {}) => ({ id: uid(), name, description: "", color: "#6652b5", emoji: "", cards: [], sections: [], ...extra });
const starter = () => [newBoard("Finance", { color: "#d7a15f" }), newBoard("Social", { color: "#7fa5d9" })];
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// fmtDate: a calendar date ("Mar 12, 2027") from "YYYY-MM-DD" (local day), a Date or ms. fmtDateTime adds the time.
const toDate = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)) : new Date(v));
const fmtDate = v => toDate(v).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const fmtDateTime = t => new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; // local "YYYY-MM-DD"
const bytes = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB";
const words = s => (s.trim().match(/\S+/g) || []).length;
const ago = t => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 1440 ? Math.floor(m / 60) + "h ago" : Math.floor(m / 1440) + "d ago"; };
const attSize = a => a.size || Math.floor((a.data || "").length * 0.75);
function textOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return "#000";
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 < 140 ? "#fff" : "#000";
}
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Case-insensitive literal matches as [start, end) ranges, found on the raw text (never on escaped HTML).
function findRanges(text, q) {
  const out = []; if (!q || !q.trim()) return out;
  let re; try { re = new RegExp(escRe(q), "giu"); } catch { return out; }
  for (let m; (m = re.exec(text));) { if (!m[0]) { re.lastIndex++; continue; } out.push([m.index, m.index + m[0].length]); }
  return out;
}
const markRanges = (text, ranges) => { let html = "", at = 0; for (const [s, e] of ranges) { html += esc(text.slice(at, s)) + "<mark>" + esc(text.slice(s, e)) + "</mark>"; at = e; } return html + esc(text.slice(at)); };
const highlight = (text, q) => { const t = String(text ?? ""); return markRanges(t, findRanges(t, q)); };

const ICONS = {
  plus: "M12 5v14M5 12h14", x: "M18 6 6 18M6 6l12 12", check: "M20 6 9 17l-5-5",
  search: "M21 21l-4.3-4.3M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z",
  lock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4",
  sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M17.9 17.9A10.9 10.9 0 0 1 12 19c-6.4 0-10-7-10-7a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9.8 9.8 0 0 1 12 4c6.4 0 10 7 10 7a18.6 18.6 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2M2 2l20 20",
  pin: "M12 17v5M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
  copy: "M9 9h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  trash: "M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2",
  clip: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  dots: "M5 12h.01M12 12h.01M19 12h.01", edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z", sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  auto: "M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 21h8M12 17v4",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  key: "M7.5 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM21 2l-9.6 9.6M15.5 7.5l3 3L22 7l-3-3",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6",
  folder: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z",
  refresh: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5", left: "M15 18l-6-6 6-6", right: "M9 18l6-6-6-6", up: "M18 15l-6-6-6 6", down: "M6 9l6 6 6-6",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z",
  keyboard: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10",
  // 2.0
  note: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8",
  creditCard: "M3 4h18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM1 10h22",
  wifi: "M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01",
  idCard: "M3 4h18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 17a3 3 0 0 1 6 0M14 9h5M14 13h5",
  ticket: "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2zM13 5v2M13 17v2M13 11v2",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  history: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2",
  calendar: "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18",
  tag: "M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01",
  hash: "M4 9h16M4 15h16M10 3 8 21M16 3l-2 18",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z",
  undo: "M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13",
  smile: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01",
  grip: "M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01",
  link: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3",
  alert: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  usb: "M7 2h10v8H7zM5 10h14v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM10 5v2M14 5v2",
  shieldCheck: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  redact: "M4 6h16M4 18h16M4 10h11v4H4z",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  checkSquare: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  square: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  star: "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z",
  zap: "M13 2 3 14h9l-1 8 10-12h-9z"
};
const ico = (n, extra = "") => `<svg class="i ${extra}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;

/* ---------- data ----------
   normalize() runs once when a vault is opened or created (and on anything imported): it coerces every
   field to the right type, fills defaults for vaults written by 1.x, drops invalid entries and keeps
   unknown keys. Everything that creates cards or boards uses blank() / newBoard(), so data stays normalized. */
const obj = v => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v, max = 1e7) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").slice(0, max);
const num = (v, fallback) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
function validDue(s) { // "YYYY-MM-DD", a real local calendar date
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number), t = new Date(y, m - 1, d);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
}
// Tags: no whitespace or commas (spaces become hyphens, commas are dropped), no leading "#", 1..32 chars.
function normTag(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/,/g, "").trim().replace(/^#+/, "").trim().replace(/\s+/g, "-").slice(0, 32);
}
function normTags(list) { // max 20 per card, unique case-insensitively (first spelling wins)
  const seen = new Set(), out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const t = normTag(raw);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase()); out.push(t);
    if (out.length >= 20) break;
  }
  return out;
}
const normFields = (list, changed) => (Array.isArray(list) ? list : []).filter(obj).slice(0, 200).map(f => ({
  ...f, id: str(f.id, 64) || uid(), key: typeof f.key === "string" && /^[a-z]{1,20}$/.test(f.key) ? f.key : "",
  label: str(f.label, 64), value: str(f.value, 10000), type: FIELD_TYPES.includes(f.type) ? f.type : "text", changed: num(f.changed, changed)
}));
const normAtts = list => (Array.isArray(list) ? list : []).filter(obj).map(a => ({
  ...a, ...(a.id != null ? { id: str(a.id, 64) } : {}), name: str(a.name, 255) || "file", mime: str(a.mime, 127) || "application/octet-stream",
  size: num(a.size, typeof a.data === "string" ? Math.floor(a.data.length * 0.75) : 0)
}));
function normContent(c, updated) { // the editable part of a card (also used for history versions and drafts)
  return {
    title: str(c.title), body: str(c.body), color: HEX.test(c.color) ? c.color : "#6652b5",
    template: typeof c.template === "string" && Object.hasOwn(TEMPLATES, c.template) ? c.template : "",
    fields: normFields(c.fields, updated), tags: normTags(c.tags), due: validDue(c.due) ? c.due : "",
    attachments: normAtts(c.attachments)
  };
}
function normCard(c) {
  const updated = num(c.updated, Date.now());
  return {
    ...c, ...normContent(c, updated), id: str(c.id, 64) || uid(), section: str(c.section, 64), pinned: !!c.pinned, created: num(c.created, updated), updated,
    history: (Array.isArray(c.history) ? c.history : []).filter(obj).slice(0, 10).map(v => ({ at: num(v.at, 0), ...normContent(v, num(v.at, 0)) }))
  };
}
const normSections = list => { const seen = new Set(); return (Array.isArray(list) ? list : []).filter(obj).slice(0, 100)
  .map(s => ({ ...s, id: str(s.id, 64) || uid(), title: str(s.title, 80).trim() || "Untitled" })).filter(s => !seen.has(s.id) && seen.add(s.id)); };
const normBoard = b => ({
  ...b, sections: normSections(b.sections), id: str(b.id, 64) || uid(), name: str(b.name, 200) || "Untitled board", description: str(b.description, 2000),
  color: HEX.test(b.color) ? b.color : "#6652b5", emoji: typeof b.emoji === "string" && b.emoji.trim().length <= 16 ? b.emoji.trim() : "",
  cards: (Array.isArray(b.cards) ? b.cards : []).filter(obj).map(normCard)
});
const DRAFT_KEY = /^(new:)?[\w-]{1,64}$/;
function normDraft(d, key, now, depth = 0) { // null when invalid; `older` (an older draft of the same card it keeps) is normalized too
  key = typeof key === "string" ? key : d?.key;
  if (typeof key !== "string" || !DRAFT_KEY.test(key) || !obj(d) || !obj(d.card)) return null;
  const n = { ...d, key, cardId: str(d.cardId, 64), boardId: str(d.boardId, 64), at: num(d.at, now), card: { ...normContent(d.card, now), pinned: !!d.card.pinned } };
  const older = depth < 50 && obj(d.older) ? normDraft(d.older, key, now, depth + 1) : null;
  if (older) n.older = older; else delete n.older;
  return n;
}
function normSettings(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(obj(raw) ? raw : {}) };
  if (!["system", "light", "dark"].includes(s.theme)) s.theme = "system";
  if (!["manual", "recent", "oldest", "az"].includes(s.sort)) s.sort = "manual";
  if (!(num(s.autoLockMin, -1) >= 0)) s.autoLockMin = DEFAULT_SETTINGS.autoLockMin;
  if (!(num(s.clipClear, -1) >= 0)) s.clipClear = DEFAULT_SETTINGS.clipClear;
  if (!PANIC_KEYS.includes(s.panicKey)) s.panicKey = "";
  if (!DUE_SOON_CHOICES.includes(s.dueSoonDays)) s.dueSoonDays = DEFAULT_SETTINGS.dueSoonDays;
  if (!validDue(s.dueToastDay)) s.dueToastDay = "";
  for (const k of ["lockOnMinimize", "privacy", "blurOnBlur", "protect", "lockOnSleep", "totp", "formatted", "attachInfoSeen"]) s[k] = !!s[k];
  return s;
}
function normalize(v) {
  if (Array.isArray(v)) v = { boards: v };
  if (!obj(v)) v = {};
  const now = Date.now(), seen = new Set();
  const unique = x => { if (!x.id || seen.has(x.id)) x.id = uid(); seen.add(x.id); return x; }; // ids must be unique vault-wide
  const boards = (Array.isArray(v.boards) ? v.boards : []).filter(obj).map(normBoard);
  boards.forEach(b => { unique(b); b.cards.forEach(unique); });
  if (!boards.length) boards.push(newBoard("My board"));
  const index = t => Math.max(0, Math.floor(num(t.index, 0)));
  const drafts = list => (Array.isArray(list) ? list : []).map(d => normDraft(d, d?.key, now)).filter(Boolean);
  const trash = (Array.isArray(v.trash) ? v.trash : []).filter(obj).map(t => {
    if (t.kind !== "card" && t.kind !== "board") return t; // unknown kinds (a newer version's) are kept untouched
    const base = { ...t, id: str(t.id, 64) || uid(), deletedAt: num(t.deletedAt, now), index: index(t), drafts: drafts(t.drafts) };
    if (t.kind === "card" && obj(t.card)) return { ...base, card: unique(normCard(t.card)), boardId: str(t.boardId, 64), boardName: str(t.boardName, 200) };
    if (t.kind === "board" && obj(t.board)) { const b = unique(normBoard(t.board)); b.cards.forEach(unique); return { ...base, board: b }; }
    return null;
  }).filter(Boolean);
  const draftMap = {};
  for (const [key, d] of Object.entries(obj(v.drafts) ? v.drafts : {})) { const n = normDraft(d, key, now); if (n) draftMap[key] = n; }
  return { ...v, boards, settings: normSettings(v.settings), trash, drafts: draftMap };
}
function board() {
  let b = data.boards.find(x => x.id === boardId);
  if (!b) { if (!data.boards.length) data.boards.push(newBoard("My board")); b = data.boards[0]; boardId = b.id; }
  return b;
}

/* ---------- shared card helpers (used by several features) ---------- */
// The text that search, smart lists and the quick switcher look at. Values of secret fields are never included.
const cardText = (c, bd) => [c.title, c.body, bd?.name || "", ...c.fields.flatMap(f => isSecretField(f) ? [f.label] : [f.label, f.value])].join("\n");
function dueInfo(due) { // null, or {date, days (negative = overdue), overdue, soon}
  if (!validDue(due)) return null;
  const [y, m, d] = due.split("-").map(Number), date = new Date(y, m - 1, d), today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((date - today) / 864e5); // round: DST days are 23/25 hours long
  return { date, days, overdue: days < 0, soon: days >= 0 && days <= S().dueSoonDays };
}
const fmtDay = d => fmtDate(d); // Date → "Mar 12, 2027" (same as fmtDate)
const templateIcon = t => (Object.hasOwn(TEMPLATES, t || "") ? TEMPLATES[t].icon : "");
const allCards = () => data.boards.flatMap(b => b.cards.map(c => ({ c, b }))); // live cards only (trash is separate)
const S = () => data?.settings || DEFAULT_SETTINGS;

/* ---------- redaction (single source of truth for ||hidden text||) ----------
   ||inner|| on one line; inner starts and ends with a non-space and may be intraword; \| escapes a pipe (\\ a backslash). */
function redactRanges(text) { // → [[start, end, innerStart, innerEnd]], in order, linear time
  const s = String(text ?? ""), n = s.length, out = [];
  for (let i = 0; i < n;) {
    let eol = s.indexOf("\n", i); if (eol < 0) eol = n;
    const pipes = []; // unescaped "||" pairs on this line, left to right
    for (let k = i; k < eol - 1; k++) {
      if (s[k] === "\\" && (s[k + 1] === "|" || s[k + 1] === "\\")) { k++; continue; }
      if (s[k] === "|" && s[k + 1] === "|") { pipes.push(k); k++; }
    }
    for (let p = 0; p < pipes.length;) {
      const open = pipes[p], inner = open + 2;
      if (inner >= eol || /\s/.test(s[inner])) { p++; continue; }
      let q = p + 1;
      while (q < pipes.length && !(pipes[q] > inner && !/\s/.test(s[pipes[q] - 1]))) q++;
      if (q >= pipes.length) break; // no closer for this opener, so none for any later one on this line either
      out.push([open, pipes[q] + 2, inner, pipes[q]]); p = q + 1;
    }
    i = eol + 1;
  }
  return out;
}
// The text with every redaction replaced (copy: "[redacted]", export blackout: "██████").
function stripRedactions(text, replacement = "[redacted]") {
  const s = String(text ?? ""); let out = "", at = 0;
  for (const [a, b] of redactRanges(s)) { out += s.slice(at, a) + replacement; at = b; }
  return out + s.slice(at);
}

/* ---------- saving ----------
   save(opts) coalesces: at most one save in flight plus one pending. A request made while a save runs joins the pending one,
   so every caller's promise resolves with the result of the save that included its changes. Failures show the sticky save
   banner (no toast storm); the next successful save clears it. opts: {quiet} skips the "Saved" flash, {force} skips the conflict check. */
let saveRun = null, savePending = null, saveFailed = null, saveClosed = false;
let restoreHeld = null; // {promise, resolve, quiet, force}: saves asked for while a backup restore runs (`restoring`), see restoreSettled
function save(opts = {}) {
  if (!data || saveClosed) return Promise.resolve({ ok: false, code: "locked", error: "The vault is locked." });
  if (restoring) { // main is writing the backup over the vault: never write the old notes after it
    if (!restoreHeld) { let resolve; restoreHeld = { promise: new Promise(r => (resolve = r)), resolve, quiet: true, force: false }; }
    restoreHeld.quiet = restoreHeld.quiet && !!opts.quiet; restoreHeld.force = restoreHeld.force || !!opts.force;
    return restoreHeld.promise;
  }
  if (!saveRun) return (saveRun = runSave(opts));
  if (savePending) { savePending.quiet = savePending.quiet && !!opts.quiet; savePending.force = savePending.force || !!opts.force; return savePending.promise; }
  const p = savePending = { quiet: !!opts.quiet, force: !!opts.force };
  const next = () => { savePending = null; saveRun = null; return save(p); };
  p.promise = saveRun.then(next, next);
  return p.promise;
}
// End of a backup restore (trash.js trashRunRestore, after `restoring` is cleared). applied: `data` was replaced by the backup,
// so the held saves (of the notes from before) are dropped and resolve as not saved; otherwise they run now.
function restoreSettled(applied) {
  const h = restoreHeld; restoreHeld = null; if (!h) return;
  if (applied) h.resolve({ ok: false, code: "restored", error: "A backup was restored over these changes." }); else save(h).then(h.resolve);
}
async function runSave({ quiet = false, force = false }) {
  const e = epoch;
  let r;
  try {
    if (saveFailed?.code === "conflict" && !force) r = saveFailed; // saving is paused until the user chooses Overwrite or Lock and reload
    else r = await window.atlas.saveVault(data, force ? { force: true } : undefined);
  } catch (err) { r = { ok: false, error: err?.message || String(err) }; }
  r = r || { ok: false, error: "unknown error" };
  if (saveRun && savePending == null) saveRun = null; // nothing queued behind this one
  if (e !== epoch) return r; // locked meanwhile: leave the UI alone
  if (r.ok) {
    lastSaved = r.at || Date.now(); saveFailed = null; hideBanner("save");
    const el = $("#savedat");
    if (el) { el.textContent = "Saved " + hhmm(lastSaved); if (!quiet) { el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); } }
  } else if (r.code !== "locked") { saveFailed = r; showSaveBanner(r); }
  return r;
}
function showSaveBanner(r) {
  const retry = { label: "Retry", run: () => persist("Changes saved") };
  if (r.code === "conflict") showBanner("save", { kind: "error", text: "This vault was changed by another copy of RedactPad. Saving is paused so nothing is overwritten.", actions: [
    { label: "Overwrite", run: () => save({ force: true }).then(x => { if (x.ok) toast("Changes saved"); }) },
    { label: "Lock and reload", run: () => lock("manual", { discard: true }) }] });
  else if (r.code === "missing-drive" || r.code === "missing-file") {
    const locate = { label: "Locate vault…", run: async () => { const e = epoch, l = await window.atlas.locateVault(); if (!live(e)) return; if (l?.ok) persist("Changes saved"); else if (!l?.canceled) toast(l?.error || "That isn't this vault.", "error"); } };
    // missing-file: the folder is there, only the vault file is gone; "Save here again" writes it again at the same path
    if (r.code === "missing-file") showBanner("save", { kind: "error", text: "Can't save: the vault file was deleted or moved.", actions: [
      { label: "Save here again", run: () => save({ force: true }).then(x => { if (x.ok) toast("Changes saved"); }) }, locate] });
    else showBanner("save", { kind: "error", text: "Can't save: the vault's drive or folder isn't available.", actions: [retry, locate] });
  }
  else showBanner("save", { kind: "error", text: "Can't save: " + (r.error || "unknown error"), actions: [retry] });
}
async function persist(msg) {
  const r = await save();
  if (r?.ok && msg) toast(msg);
  return !!r?.ok;
}

/* ---------- banners ----------
   showBanner(id, {kind: "warn"|"error"|"info", text, actions: [{label, run}], dismissible, onDismiss}) / hideBanner(id).
   Rendered by renderBanners() into #banners at the top of the main content (renderShell keeps the container and calls it);
   kept across re-renders, cleared on lock. Ids in use: save, missing (core), drafts (history.js). */
const banners = new Map();
function showBanner(id, opts) { banners.set(id, { kind: "info", actions: [], ...opts }); renderBanners(); }
function hideBanner(id) { if (banners.delete(id)) renderBanners(); }
function renderBanners() {
  const el = $("#banners"); if (!el) return;
  const focused = el.contains(document.activeElement) ? document.activeElement.dataset.bfocus : null;
  const rank = { error: 0, warn: 1 }; // errors first, then warnings, then info
  el.innerHTML = [...banners].sort((a, c) => (rank[a[1].kind] ?? 2) - (rank[c[1].kind] ?? 2)).map(([id, b]) => `<div class="banner ${esc(b.kind)}" role="${b.kind === "error" ? "alert" : "status"}" data-banner="${esc(id)}">${ico(b.kind === "info" ? "info" : "alert")}<span class="banner-text">${esc(b.text)}</span><span class="banner-actions">${(b.actions || []).map((a, i) => `<button type="button" class="banner-btn" data-ba="${i}" data-bfocus="${esc(id)}:${i}">${esc(a.label)}</button>`).join("")}${b.dismissible ? `<button type="button" class="icon-btn banner-x" data-bx data-bfocus="${esc(id)}:x" aria-label="Dismiss" title="Dismiss">${ico("x")}</button>` : ""}</span></div>`).join("");
  el.querySelectorAll("[data-banner]").forEach(row => {
    const id = row.dataset.banner, b = banners.get(id);
    row.querySelectorAll("[data-ba]").forEach(btn => btn.onclick = () => b.actions[+btn.dataset.ba].run());
    const x = row.querySelector("[data-bx]"); if (x) x.onclick = () => { hideBanner(id); b.onDismiss?.(); };
  });
  if (focused) el.querySelector(`[data-bfocus="${CSS.escape(focused)}"]`)?.focus();
}

/* ---------- shared helpers ---------- */
const strengthLabel = score => (score < 40 ? "Weak" : score < 65 ? "Fair" : score < 85 ? "Good" : "Strong");
// Copy a password, code or other secret: always cleared after clipClear seconds, at most 30 (30 when "Never").
async function copySecret(value, label = "") {
  const sec = Math.min(S().clipClear || 30, 30);
  const ok = await window.atlas.copyText(String(value ?? ""), sec);
  if (ok === false) { toast("Could not copy.", "error"); return false; }
  toast(`Copied${label ? " " + label : ""} · clipboard clears in ${sec}s`);
  return true;
}
// Progress events from main (op: upgrade | adopt | export | restore). watchProgress(op, fn({done, total})) → unsubscribe.
const progressWatchers = new Set();
function watchProgress(op, fn) { const w = { op, fn }; progressWatchers.add(w); return () => progressWatchers.delete(w); }
function onProgressEvent(p) { progressWatchers.forEach(w => { if (!w.op || w.op === p?.op) w.fn(p); }); }
const pct = p => (p?.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0);

/* ---------- toast / layers ---------- */
// toast(text, kind, {action: {label, run}, ms}) — a toast with an action (e.g. Undo) stays 8 s, pauses while hovered or focused,
// and takes clicks; F6 moves focus to the newest action toast and back. Returns {el, dismiss}. While a layer (panel, dialog) is
// open, an action may re-render what is behind it but never moves focus out of that layer.
let toastReturn = null; // where F6 / Esc / the action sends focus back to
function toast(text, kind = "ok", { action, ms } = {}) {
  const t = document.createElement("div"); t.className = "toast " + kind + (action ? " has-action" : "");
  t.setAttribute("role", kind === "error" ? "alert" : "status");
  t.innerHTML = ico(kind === "error" ? "x" : kind === "info" ? "info" : "check") + `<span>${esc(text)}</span>` + (action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : "");
  $("#toasts").appendChild(t);
  let timer = 0, hover = false, focus = false;
  const back = () => { if (t.contains(document.activeElement)) { const r = toastReturn; toastReturn = null; if (r && document.contains(r)) r.focus({ preventScroll: true }); else document.activeElement.blur(); } };
  const dismiss = () => { clearTimeout(timer); if (t.classList.contains("out")) return; back(); t.classList.add("out"); setTimeout(() => t.remove(), 220); };
  const arm = () => { clearTimeout(timer); if (!hover && !focus) timer = setTimeout(dismiss, ms || (action ? 8000 : kind === "error" ? 5000 : 2200)); };
  if (action) {
    const btn = t.querySelector(".toast-action");
    btn.onclick = () => {
      const top = layers.at(-1);
      dismiss(); // focus goes back where it was (a click remembers that on focusin)
      const was = document.activeElement;
      const keep = () => { if (top && layers.at(-1) === top && !top.el.contains(document.activeElement)) ((top.el.contains(was) && was) || layerFocusables(top.el)[0])?.focus({ preventScroll: true }); };
      const r = action.run(); keep(); if (r?.then) r.then(keep, keep);
    };
    btn.addEventListener("keydown", e => { if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); back(); } });
    t.addEventListener("pointerenter", () => { hover = true; clearTimeout(timer); });
    t.addEventListener("pointerleave", () => { hover = false; arm(); });
    t.addEventListener("focusin", e => { focus = true; clearTimeout(timer); if (!toastReturn && e.relatedTarget && !t.contains(e.relatedTarget)) toastReturn = e.relatedTarget; });
    t.addEventListener("focusout", () => { focus = false; arm(); });
  }
  arm();
  return { el: t, dismiss };
}
// F6: focus the newest action toast; F6 again (or Esc) goes back to where you were.
function toggleToastFocus() {
  const box = $("#toasts");
  if (box.contains(document.activeElement)) { const r = toastReturn; toastReturn = null; if (r && document.contains(r)) r.focus({ preventScroll: true }); else document.activeElement.blur(); return true; }
  const btn = [...box.querySelectorAll(".toast.has-action:not(.out) .toast-action")].at(-1);
  if (!btn) return false;
  toastReturn = document.activeElement; btn.focus(); return true;
}
const layers = [];
function openLayer(el, { dismiss, onClose } = {}) {
  const layer = { el, prev: document.activeElement, dismiss: dismiss || (() => closeLayer(el)), onClose };
  layers.push(layer); document.body.appendChild(el);
  return layer;
}
function closeLayer(el) {
  const i = layers.findIndex(l => l.el === el); if (i < 0) return;
  const [l] = layers.splice(i, 1);
  l.onClose?.();
  el.classList.add("out"); setTimeout(() => el.remove(), 190);
  if (l.prev && document.contains(l.prev)) l.prev.focus?.();
}
function closeAllLayers() { const all = layers.splice(0); all.forEach(l => { l.onClose?.(); l.el.remove(); }); document.querySelectorAll(".board-menu").forEach(x => x.remove()); }
const layerFocusables = el => [...el.querySelectorAll("button:not([disabled]),input:not([disabled]),textarea,select,[tabindex]:not([tabindex='-1'])")].filter(x => x.offsetParent !== null);
function trapTab(e) {
  if (e.key !== "Tab" || !layers.length) return;
  const top = layers.at(-1).el, els = layerFocusables(top);
  if (!els.length) return;
  const first = els[0], last = els.at(-1);
  if (!top.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; } // focus got lost behind the layer
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
// dialogCls goes on the <section> before it is shown, so the size is right from the first frame.
function modal(html, { cls = "", wide = false, dialogCls = "", dismiss } = {}) {
  const wrap = document.createElement("div"); wrap.className = "modal center " + cls;
  wrap.innerHTML = `<section class="dialog ${wide ? "wide" : ""} ${dialogCls}" role="dialog" aria-modal="true">${html}</section>`;
  const layer = openLayer(wrap, { dismiss });
  wrap.addEventListener("mousedown", e => { if (e.target === wrap) layer.dismiss(); });
  const first = wrap.querySelector("input,textarea"); (first || wrap.querySelector("button"))?.focus({ preventScroll: true }); // a dialog that overflows opens at its top
  return wrap;
}
// askToConfirm({title, text, confirmLabel, danger, html}) → Promise<bool>. danger:false gives a neutral (primary) button;
// html (trusted markup built with esc()) replaces the text paragraph.
function askToConfirm({ title, text, message, confirmLabel = "Delete", danger = true, html }) {
  return new Promise(resolve => {
    const wrap = document.createElement("div"); wrap.className = "modal center confirm";
    wrap.innerHTML = `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cfm-t" aria-describedby="cfm-d"><h2 id="cfm-t">${esc(title)}</h2><div id="cfm-d">${html ?? `<p>${esc(text ?? message ?? "")}</p>`}</div><div class="confirm-actions"><button type="button" class="secondary" data-c="0">Cancel</button><button type="button" class="${danger ? "confirm-delete" : "primary"}" data-c="1">${esc(confirmLabel)}</button></div></section>`;
    let done = false;
    const finish = v => { if (done) return; done = true; closeLayer(wrap); resolve(v); };
    openLayer(wrap, { dismiss: () => finish(false) });
    wrap.querySelector('[data-c="0"]').onclick = () => finish(false);
    wrap.querySelector('[data-c="1"]').onclick = () => finish(true);
    wrap.addEventListener("mousedown", e => { if (e.target === wrap) finish(false); });
    wrap.querySelector('[data-c="0"]').focus(); // Enter never confirms (a delete, opening a link) by accident
  });
}
// showMenu(items, x, y, anchor): items are "-" | {head} | {label, icon, run, danger, disabled, title, pv}. Fixed position, z 10000.
// pv: the label is a board name or title (blurred in privacy mode). Choosing an item focuses the anchor first, so a dialog the
// item opens returns focus there when it closes.
function showMenu(items, x, y, anchor) {
  document.querySelectorAll(".board-menu").forEach(m => m.remove());
  const menu = document.createElement("div"); menu.className = "board-menu"; menu.setAttribute("role", "menu");
  menu.innerHTML = items.map((it, i) => it === "-" ? "<hr>" : it.head ? `<div class="menu-head" role="presentation">${esc(it.head)}</div>` : `<button type="button" role="menuitem" data-i="${i}" class="${it.danger ? "menu-danger" : ""}" ${it.disabled ? `disabled aria-disabled="true"` : ""} ${it.title ? `title="${esc(it.title)}"` : ""}>${it.icon ? ico(it.icon) : ""}${it.pv ? `<span class="pv">${esc(it.label)}</span>` : esc(it.label)}</button>`).join("");
  document.body.appendChild(menu);
  const w = menu.offsetWidth, h = menu.offsetHeight; // layout size (getBoundingClientRect is scaled by the pop animation)
  menu.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + "px";
  const close = () => { menu.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", keys, true); };
  const away = e => { if (!menu.contains(e.target)) close(); };
  const keys = e => {
    if (e.key === "Escape") { if (e.isComposing || e.keyCode === 229) return; e.preventDefault(); e.stopPropagation(); close(); anchor?.focus?.(); return; }
    if (e.key === "Tab") { close(); anchor?.focus?.({ preventScroll: true }); return; } // Tab moves on from the menu button
    const btns = [...menu.querySelectorAll("button:not([disabled])")], i = btns.indexOf(document.activeElement);
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: btns.length - 1 }[e.key];
    if (go != null && btns.length) { e.preventDefault(); e.stopPropagation(); btns[(go + btns.length) % btns.length].focus(); }
  };
  menu.querySelectorAll("[data-i]").forEach(b => b.onclick = () => { close(); if (anchor && document.contains(anchor)) anchor.focus?.({ preventScroll: true }); items[+b.dataset.i].run(); });
  document.addEventListener("keydown", keys, true);
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0); // not the click that opened the menu
  menu.querySelector("button:not([disabled])")?.focus();
}

/* ---------- links (F10) ----------
   Links in notes and fields never open without asking, and only web and email links are allowed (main checks again).
   safeUrl(raw) → the normalized href, or null: ≤ 2048 chars, no control characters, http/https with a hostname and no
   user/password, or mailto rebuilt with only to/subject/body/cc. */
function safeUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s.length > 2048 || /[\u0000-\u001f\u007f-\u009f]/.test(s)) return null;
  let u; try { u = new URL(s); } catch { return null; }
  if (u.protocol === "http:" || u.protocol === "https:") return u.hostname && !u.username && !u.password && u.href.length <= 2048 ? u.href : null;
  if (u.protocol !== "mailto:") return null;
  let to; try { to = decodeURIComponent(u.pathname); } catch { return null; }
  if (/[\u0000-\u001f\u007f-\u009f]/.test(to)) return null;
  const keep = [], seen = new Set();
  for (const [k, v] of u.searchParams) { const key = k.toLowerCase(); if (["subject", "body", "cc"].includes(key) && !seen.has(key)) { seen.add(key); keep.push(key + "=" + encodeURIComponent(v)); } }
  const href = "mailto:" + encodeURI(to).replace(/[?#]/g, encodeURIComponent) + (keep.length ? "?" + keep.join("&") : "");
  return href.length <= 2048 ? href : null;
}
const midTrunc = (s, max = 120) => (s.length <= max ? s : s.slice(0, Math.ceil(max * 0.6)) + "…" + s.slice(-Math.floor(max * 0.4)));
async function openExternal(url) {
  const href = safeUrl(url);
  if (!href) { toast("Only web and email links can be opened.", "error"); return false; }
  const u = new URL(href), host = u.protocol === "mailto:" ? decodeURIComponent(u.pathname) || "Email" : u.host;
  const html = `<p class="link-host"><b>${esc(host)}</b></p><p class="link-url" title="${esc(href)}">${esc(midTrunc(href))}</p>`;
  if (!await askToConfirm({ title: "Open link", html, confirmLabel: "Open", danger: false })) return false;
  const ok = await window.atlas.openLink(href);
  if (!ok) toast("Could not open the link.", "error");
  return !!ok;
}

/* ---------- settings application ---------- */
const darkMQ = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const t = S().theme;
  document.documentElement.dataset.theme = t === "system" ? (darkMQ.matches ? "dark" : "light") : t;
}
darkMQ.addEventListener?.("change", applyTheme);
function applySettings() {
  applyTheme();
  document.body.classList.toggle("privacy", !!S().privacy);
  window.atlas.protectWindow(!!S().protect);
}
function setSetting(k, v) { data.settings[k] = v; applySettings(); persist(); if (k === "lockOnSleep" || k === "panicKey") syncLockOptions(); }
// F4: main locks on sleep / screen lock and owns the global panic hotkey; it learns the settings after every unlock and change.
// If the hotkey is taken, the choice is kept (retried after the next unlock) and Settings shows a warning under the row.
let panicWarning = "";
const keyLabel = k => k.replace("CommandOrControl", MOD);
async function syncLockOptions() {
  if (!data) return;
  const e = epoch, want = S().panicKey;
  const r = await window.atlas.setLockOptions({ lockOnSleep: S().lockOnSleep, panicKey: want });
  if (!live(e)) return;
  const was = panicWarning;
  panicWarning = want && r?.panicKey !== want ? `${keyLabel(want)} is used by another app, so the panic hotkey is off.` : "";
  const w = document.querySelector("#panicwarn"); if (w) w.textContent = panicWarning;
  if (panicWarning && panicWarning !== was) toast(panicWarning, "error");
}

/* ---------- shell + rendering ---------- */
function visibleCards(b) {
  const list = b.cards.slice(), sort = S().sort;
  if (sort === "recent") list.sort((a, c) => c.updated - a.updated);
  else if (sort === "oldest") list.sort((a, c) => a.updated - c.updated);
  else if (sort === "az") list.sort((a, c) => (a.title || "").localeCompare(c.title || "", undefined, { sensitivity: "base" }));
  return [...list.filter(c => c.pinned), ...list.filter(c => !c.pinned)];
}
function renderShell() {
  $("#app").innerHTML = `<div class="shell">
  <aside class="sidebar org-side">
    <div class="brand" id="brand" role="button" tabindex="0" title="About RedactPad"><img src="../assets/redactpad-icon.png" alt=""><div><b>Redact<span>Pad</span></b><small>ENCRYPTED NOTES</small></div></div>
    <div class="org-scroll" id="orgScroll">
      <div class="label org-sec" id="orgBoardsLabel">YOUR BOARDS</div>
      <nav id="nav" aria-labelledby="orgBoardsLabel"></nav>
      <button class="addboard" id="addboard">${ico("plus")} Add a board</button>
      <div class="label org-sec" id="orgSmartLabel">SMART LISTS</div>
      <nav id="orgSmart" aria-labelledby="orgSmartLabel"></nav>
    </div>
    <div class="side-foot">
      <div class="status"><b>${ico("shield")} Encrypted vault</b>Offline · <span class="savedat" id="savedat">${lastSaved ? "Saved " + hhmm(lastSaved) : "Up to date"}</span></div>
      <div class="side-actions"><button class="side-btn" id="settingsBtn" title="Settings (${MOD}+,)">${ico("sliders")} Settings</button><button class="side-btn lock" id="logout" title="Lock vault (${MOD}+L)">${ico("lock")} Lock</button></div>
    </div>
  </aside>
  <main class="main">
    <header class="top">
      <div class="crumb" id="crumb"></div>
      <div class="top-controls">
        <span class="lockchip hidden" id="lockchip">${ico("lock")}<span id="lockleft"></span></span>
        <div class="searchwrap">${ico("search")}<input id="search" class="search" placeholder="Search all boards…" value="${esc(search)}" aria-label="Search all boards" autocomplete="off"><kbd class="sk" id="sk">${MOD} F</kbd><button class="icon-btn clear hidden" id="clearSearch" aria-label="Clear search">${ico("x")}</button></div>
        <button class="icon-btn" id="privacyBtn" aria-label="Toggle privacy mode" title="Privacy mode — blur card titles (${MOD}+Shift+H)">${ico("eye")}</button>
      </div>
    </header>
    <div class="banners" id="banners"></div>
    <div class="scroller"><section class="content" id="content"></section></div>
  </main></div><div class="org-sr" id="orgLive" aria-live="polite"></div>`;
  $("#addboard").onclick = () => showBoardForm();
  $("#settingsBtn").onclick = showSettings;
  $("#brand").onclick = showAbout;
  $("#brand").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showAbout(); } };
  $("#logout").onclick = () => lock("manual");
  $("#privacyBtn").onclick = () => setSetting("privacy", !S().privacy);
  // clearing the search (× or Esc) goes back to the view that was showing before
  $("#clearSearch").onclick = () => { search = ""; $("#search").value = ""; $("#search").focus(); renderCards(); };
  $("#search").oninput = e => { search = e.target.value; renderCards(false); };
  renderNav(); renderCards(true);
  renderBanners(); // keep: the #banners container and this call are a foundation contract
}
// Sidebar: YOUR BOARDS (drag to reorder) + Add a board, SMART LISTS, TAGS — one scroll region between the brand and the footer.
function renderNav() {
  const nav = $("#nav"); if (!nav || !data) return;
  const b = board(), onBoard = view.type === "board";
  nav.innerHTML = data.boards.map(x => { const on = onBoard && x.id === b.id; return `<div class="board-row org-brow" data-row="${esc(x.id)}"><button class="board ${on ? "active" : ""}" data-board="${esc(x.id)}" draggable="true" ${on ? `aria-current="page"` : ""}>${x.emoji ? `<span class="org-emoji" aria-hidden="true">${esc(x.emoji)}</span>` : `<i class="dot" style="background:${esc(x.color)}"></i>`}<span class="boardname pv">${esc(x.name)}</span><small>${x.cards.length}</small></button><button class="board-edit" data-board-menu="${esc(x.id)}" title="Board options" aria-label="Options for ${esc(x.name)}" aria-haspopup="menu">${ico("dots")}</button></div>`; }).join("");
  $("#orgSmart").innerHTML = orgSmartNavHTML();
  nav.querySelectorAll("[data-board]").forEach(el => el.onclick = () => { if (view.type === "board" && boardId === el.dataset.board && !search) return; setView({ type: "board", id: el.dataset.board }); });
  nav.querySelectorAll("[data-board-menu]").forEach(el => el.onclick = e => {
    e.stopPropagation(); const bd = data.boards.find(x => x.id === el.dataset.boardMenu); const r = el.getBoundingClientRect();
    if (bd) showMenu(orgBoardMenu(bd), r.right + 6, r.top, el);
  });
  orgWireBoardDrag(nav);
  document.querySelectorAll("#orgSmart [data-smart]").forEach(el => el.onclick = () => { if (view.type === "smart" && view.id === el.dataset.smart && !search) return; setView({ type: "smart", id: el.dataset.smart }); });
  document.querySelector("#orgScroll .active")?.scrollIntoView({ block: "nearest" });
}
// The main area: search results (always global), a board, a smart list (Trash is drawn by renderTrashView) or a tag view.
function renderCards(animate = true) {
  const content = $("#content"); if (!content || !data) return;
  const q = search.trim();
  if (q && !orgSearchFrom) orgSearchFrom = { boardId };
  else if (!q && orgSearchFrom) { // back to the view from before the search; a card opened meanwhile may have moved boardId and the sidebar
    if (data.boards.some(x => x.id === orgSearchFrom.boardId)) boardId = orgSearchFrom.boardId;
    orgSearchFrom = null; renderNav();
  }
  const b = board();
  $("#crumb").innerHTML = `RedactPad &nbsp;/&nbsp; ${orgCrumb(q)}`;
  $("#clearSearch").classList.toggle("hidden", !q); $("#sk").classList.toggle("hidden", !!q);
  $("#privacyBtn").classList.toggle("on", !!S().privacy); $("#privacyBtn").innerHTML = ico(S().privacy ? "eyeOff" : "eye");
  if (!q && view.type === "smart" && view.id === "trash") { renderTrashView(content); return; }
  const v = orgViewModel(q, b);
  const manual = !q && view.type === "board" && S().sort === "manual";
  const sectioned = !q && view.type === "board" && typeof secList === "function" && secList(b).length > 0; // board titles (features/sections.js)
  const tileOpts = { q: v.hl, label: v.label, manual, animate };
  const cardsHtml = sectioned ? secBoardHTML(b, v.list, tileOpts) : v.list.map((x, i) => orgTileHTML(x, i, tileOpts)).join("");
  content.innerHTML = `<div class="${animate ? "view" : ""}">${v.head}<div class="${sectioned ? "bsecs" : "cards " + (manual ? "manual" : "")}" id="cards">${cardsHtml}</div>${v.list.length || sectioned ? "" : v.empty}</div>`;
  if (typeof secWire === "function") secWire(content, b);
  const sort = $("#sort"); if (sort) { sort.value = S().sort; sort.onchange = () => { data.settings.sort = sort.value; persist(); renderCards(true); }; }
  const nb = $("#new"); if (nb) nb.onclick = () => openCard(null);
  const en = $("#emptynew"); if (en) en.onclick = () => openCard(null);
  const back = $("#orgBack"); if (back) back.onclick = () => { setView({ type: "board" }); orgFocusActive(); };
  const grid = $("#cards");
  grid.querySelectorAll("[data-card]").forEach(el => {
    el.onclick = () => openFound(el, true);
    el.oncontextmenu = e => { e.preventDefault(); cardMenu(el, e.clientX, e.clientY); };
    el.onkeydown = e => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); const r = el.getBoundingClientRect(); cardMenu(el, r.left + 20, r.bottom - 10); } };
    if (manual) wireDrag(el);
  });
}
function findCard(el) { const bd = data.boards.find(x => x.id === el.dataset.board); const c = bd?.cards.find(x => x.id === el.dataset.card); return { bd, c }; }
// Opening a card from a smart list, tag view or search keeps that view (boardId only follows the card for the panel).
function openFound(el, viewOnly) {
  const { bd, c } = findCard(el); if (!c) return;
  if (boardId !== bd.id) { boardId = bd.id; if (view.type === "board" && !search.trim()) renderNav(); }
  openCard(c.id, viewOnly, false, { find: orgParseQuery(search).raw });
}
function cardMenu(el, x, y) {
  const { bd, c } = findCard(el); if (!c) return;
  const others = data.boards.filter(b => b.id !== bd.id);
  showMenu([
    { label: "Open", icon: "eye", run: () => openFound(el, true) },
    { label: "Edit", icon: "edit", run: () => openFound(el, false) },
    { label: c.pinned ? "Unpin" : "Pin to top", icon: "pin", run: () => { c.pinned = !c.pinned; persist(); renderNav(); renderCards(false); focusTile(c.id); } },
    { label: "Duplicate", icon: "copy", run: () => { const d = orgDuplicate(c); bd.cards.splice(bd.cards.indexOf(c) + 1, 0, d); persist("Card duplicated"); renderNav(); renderCards(false); focusTile(d.id); } },
    "-",
    ...(typeof showExport === "function" ? [{ label: "Export as Markdown…", icon: "download", run: () => showExport(c, "md") }, { label: "Export as PDF…", icon: "file", run: () => showExport(c, "pdf") }] : []),
    ...(typeof showShare === "function" ? [{ label: "Share securely…", icon: "send", run: () => showShare(c) }] : []),
    ...(typeof secMenuItems === "function" ? secMenuItems(bd, c) : []),
    ...(others.length ? ["-", { head: "MOVE TO" }, ...others.map(o => ({ label: (o.emoji ? o.emoji + " " : "") + o.name, icon: "folder", pv: true, run: () => { bd.cards = bd.cards.filter(k => k.id !== c.id); c.section = ""; o.cards.unshift(c); persist("Moved to " + o.name); renderNav(); renderCards(false); } }))] : []),
    "-", { label: "Delete", icon: "trash", danger: true, run: () => deleteCard(bd, c.id) }
  ], x, y, el);
}
// F1: deleting never asks; the card moves to Trash (with its drafts) and a toast offers Undo (Ctrl+Z). With {content} (an editor
// with unsaved changes) what is on screen is trashed and the last saved content becomes its newest history version. Returns true.
function deleteCard(bd, cardId, { content } = {}) {
  const index = data && bd ? bd.cards.findIndex(c => c.id === cardId) : -1; if (index < 0) return false;
  const saved = bd.cards[index];
  let card = saved;
  if (content) {
    card = { ...clone(content), id: saved.id, created: saved.created, updated: Date.now(), history: clone(saved.history || []) };
    const had = JSON.stringify(card.history); recordVersion(saved, card);
    if (JSON.stringify(card.history) === had && !trashSame(saved, card) && JSON.stringify(trashVersion(saved)).length <= 262144) card.history = [trashVersion(saved), ...card.history].slice(0, 10); // until history.js does it
  }
  const next = trashNeighbor(cardId);
  bd.cards.splice(index, 1);
  const drafts = trashTakeDrafts((d, key) => key === cardId || d.cardId === cardId);
  const item = { id: uid(), kind: "card", deletedAt: Date.now(), card, boardId: bd.id, boardName: bd.name, index, drafts };
  data.trash.unshift(item);
  renderNav(); renderCards(false); trashFocusAfterDelete(next);
  trashAdded(item, "Card moved to Trash");
  return true;
}
function wireDrag(el) {
  el.ondragstart = e => { dragId = el.dataset.card; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragId); setTimeout(() => el.classList.add("dragging"), 0); };
  el.ondragend = () => { dragId = null; document.querySelectorAll(".card").forEach(c => c.classList.remove("dragging", "drop-before", "drop-after")); };
  el.ondragover = e => {
    if (!dragId || dragId === el.dataset.card) return;
    const b = board(), a = b.cards.find(c => c.id === dragId), t = b.cards.find(c => c.id === el.dataset.card);
    if (!a || !t || !!a.pinned !== !!t.pinned) return; // keep pinned and unpinned groups separate
    e.preventDefault(); const r = el.getBoundingClientRect(), before = e.clientX < r.left + r.width / 2;
    el.classList.toggle("drop-before", before); el.classList.toggle("drop-after", !before);
  };
  el.ondragleave = () => el.classList.remove("drop-before", "drop-after");
  el.ondrop = e => {
    e.preventDefault(); const before = el.classList.contains("drop-before");
    el.classList.remove("drop-before", "drop-after");
    const b = board(), from = b.cards.findIndex(c => c.id === dragId); if (from < 0) return;
    const [moved] = b.cards.splice(from, 1);
    const tgt = b.cards.find(c => c.id === el.dataset.card); if (tgt) moved.section = tgt.section || ""; // dropping on a card in another title moves it there
    let to = b.cards.findIndex(c => c.id === el.dataset.card); if (!before) to++;
    b.cards.splice(to, 0, moved); persist(); renderCards(false);
  };
}

/* ---------- boards ---------- */
function boardColorPicker(selected) {
  return `<label class="dialog-label">Color</label><div class="swatches" id="bcolors">${BOARD_COLORS.map(c => `<button type="button" class="swatch ${c === selected ? "selected" : ""}" data-bc="${c}" style="background:${c}" aria-label="Board color ${c}"></button>`).join("")}</div>`;
}
function wireBoardColors(wrap, initial) {
  let chosen = initial;
  wrap.querySelectorAll("[data-bc]").forEach(b => b.onclick = () => { chosen = b.dataset.bc; wrap.querySelectorAll("[data-bc]").forEach(x => x.classList.toggle("selected", x === b)); });
  return () => chosen;
}
function showBoardForm() {
  const initial = BOARD_COLORS[data.boards.length % BOARD_COLORS.length];
  const wrap = modal(`<h2>New board</h2><p>Give this board a name and optional description.</p><input type="text" id="boardName" maxlength="48" placeholder="e.g. Projects" aria-label="Board name"><textarea id="boardDescription" maxlength="240" placeholder="What belongs on this board? (optional)" style="margin-top:10px" aria-label="Description"></textarea>${boardColorPicker(initial)}${orgEmojiField("")}<div class="dialog-error" id="boardErr" role="alert"></div><div class="dialog-actions"><button class="secondary" id="boardCancel">Cancel</button><button class="primary" id="boardCreate">Create board</button></div>`);
  const color = wireBoardColors(wrap, initial), emoji = orgWireEmoji(wrap), input = wrap.querySelector("#boardName");
  wrap.querySelector("#boardCancel").onclick = () => closeLayer(wrap);
  const go = () => {
    const name = input.value.trim(); if (!name) { input.focus(); return; }
    const em = emoji(); if (em == null) return;
    const created = newBoard(name, { description: wrap.querySelector("#boardDescription").value.trim(), color: color(), emoji: em });
    data.boards.push(created);
    closeLayer(wrap); setView({ type: "board", id: created.id }); persist("Board created");
  };
  wrap.querySelector("#boardCreate").onclick = go;
  input.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
}
function showBoardManager(bd) {
  const wrap = modal(`<h2>Edit board</h2><p>Change its name, description, color or emoji, or delete this board.</p><label class="dialog-label" for="bn">Board name</label><input type="text" id="bn" maxlength="48" value="${esc(bd.name)}"><label class="dialog-label" for="bd">Description</label><textarea id="bd" maxlength="240" placeholder="What belongs on this board?">${esc(bd.description || "")}</textarea>${boardColorPicker(bd.color)}${orgEmojiField(bd.emoji)}<div class="dialog-error" id="boardErr" role="alert"></div><div class="dialog-actions"><button class="danger" id="bdel">${ico("trash")} Delete</button><span class="grow"></span><button class="secondary" id="bcancel">Cancel</button><button class="primary" id="bsave">Save</button></div>`);
  const color = wireBoardColors(wrap, bd.color), emoji = orgWireEmoji(wrap), name = wrap.querySelector("#bn"); name.select();
  wrap.querySelector("#bcancel").onclick = () => closeLayer(wrap);
  const go = () => {
    const v = name.value.trim(); if (!v) { name.focus(); return; }
    const em = emoji(); if (em == null) return;
    bd.name = v; bd.description = wrap.querySelector("#bd").value.trim(); bd.color = color(); bd.emoji = em;
    closeLayer(wrap); renderNav(); renderCards(false); persist("Board updated");
  };
  wrap.querySelector("#bsave").onclick = go;
  wrap.querySelector("#bdel").onclick = () => { closeLayer(wrap); removeBoard(bd); };
  name.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
}
// F1: the board and its cards (with their drafts) move to Trash; Undo (Ctrl+Z) brings them back. Returns true.
function removeBoard(bd) {
  const index = data && bd ? data.boards.findIndex(x => x.id === bd.id) : -1; if (index < 0) return false;
  data.boards.splice(index, 1);
  const ids = new Set(bd.cards.map(c => c.id));
  const drafts = trashTakeDrafts((d, key) => ids.has(key) || ids.has(d.cardId));
  const item = { id: uid(), kind: "board", deletedAt: Date.now(), board: bd, index, drafts };
  data.trash.unshift(item);
  let placeholder = "";
  if (!data.boards.length) { const b = newBoard("My board"); data.boards.push(b); placeholder = b.id; }
  if (boardId === bd.id) { boardId = data.boards[Math.min(index, data.boards.length - 1)].id; if (view.type === "board") { search = ""; const s = $("#search"); if (s) s.value = ""; } }
  renderNav(); renderCards(true);
  document.querySelector(`.sidebar [data-board="${CSS.escape(boardId)}"]`)?.focus({ preventScroll: true });
  trashAdded(item, "Board moved to Trash", placeholder);
  return true;
}

/* ---------- card editor ----------
   The card panel (spec section 0, "Panel ctx protocol" and "Card panel layout"). Same order in both modes:
     header: dirty dot · board label · find bar · #history · #pin · #copy · #more · #close
     body:   #notice → #tpl (new cards) → #title → #info → #fields → #tools (edit) → note → card color (edit) → attachments
     footer: #delete · #meta · #draftchip
   Feature files plug in through ctx (their functions are stubs until each feature lands); they fill their slot, never this template:
     view mode: wireCardInfo, wireFields (renders via renderFieldsView), wireNoteView (returns a find target or null), wireDrafts
     edit/new:  wireTemplates (new only), wireCardInfo, wireFields, wireNoteTools, wireDrafts;  wireFind in both.
   The working copy is the global `editing`; whoever changes it calls ctx.changed(). An onChange listener patches only its own
   slot, only when the shown value differs, and never rebuilds an element that has focus. */
const focusTile = id => { const t = id && document.querySelector(`.card[data-card="${CSS.escape(id)}"]`); if (t) t.focus({ preventScroll: true }); return !!t; };
// After a card panel closes: its tile, else (the card isn't shown in this view) where focus already went if it's still there,
// else the first tile, the active sidebar item or New card. With another layer still open, focus stays in that layer.
function focusTileAfterClose(id) {
  if (layers.length) { const top = layers.at(-1).el; if (!top.contains(document.activeElement)) layerFocusables(top)[0]?.focus({ preventScroll: true }); return; }
  if (focusTile(id)) return;
  const a = document.activeElement; if (a && a !== document.body && document.contains(a) && !a.closest(".modal")) return; // not in a closing layer
  (document.querySelector("#cards .card[data-card]") || document.querySelector("#orgScroll .active") || $("#new") || $("#emptynew"))?.focus({ preventScroll: true });
}
const SAVE_FIRST = "Save or cancel your changes first";
function openCard(cardId, viewOnly = false, noAnim = false, opts = {}) {
  const b = board();
  const found = cardId ? b.cards.find(c => c.id === cardId) : null;
  if (cardId && !found) return;
  const isNew = !cardId;
  editing = found ? clone(found) : blank();
  if (isNew && opts.section && (b.sections || []).some(s => s.id === opts.section)) editing.section = opts.section; // "+ card" under a board title
  const draftKey = opts.draft?.key || (cardId || "new:" + editing.id);
  const snapshot = () => JSON.stringify([editing.title, editing.body, editing.color, editing.pinned, editing.template, editing.fields.map(f => [f.key, f.label, f.value, f.type]), editing.tags, editing.due, editing.attachments.map(a => a.id || a.name + attSize(a))]);
  const original = snapshot();
  if (opts.draft) Object.assign(editing, clone(opts.draft.card)); // F7: reopened from a recovered draft, so it starts out dirty
  const isDirty = () => !viewOnly && snapshot() !== original;
  const wrap = document.createElement("div"); wrap.className = "modal" + (noAnim ? " no-anim" : "");
  const swatches = COLORS.map(([n, c]) => `<button class="swatch ${editing.color?.toUpperCase() === c.toUpperCase() ? "selected" : ""}" title="${n}" aria-label="${n}" data-color="${c}" style="background:${c}"></button>`).join("")
    + (() => { const cur = String(editing.color || "").toUpperCase(), preset = COLORS.some(([, c]) => c.toUpperCase() === cur), hex = /^#[0-9a-f]{6}$/i.test(editing.color) ? editing.color : "#6652b5";
      return `<label class="swatch custom ${preset ? "" : "selected"}" title="Custom color" style="${preset ? "" : "background:" + esc(editing.color)}"><input type="color" id="customColor" value="${esc(hex)}" aria-label="Custom color"></label>`; })();
  wrap.innerHTML = `<section class="panel ${viewOnly ? "viewonly" : ""}" role="dialog" aria-modal="true" aria-label="Card">
    <header class="paneltop"><small><span class="dirty hidden" id="dirty" title="Unsaved changes" role="img" aria-label="Unsaved changes"></span><i class="cardcolor" id="cdot" style="background:${esc(editing.color)}"></i><span class="panellabel pv">${esc(b.name.toUpperCase())}</span><span class="panelkind">·　CARD</span></small>
      <div class="cardfind" id="cfwrap" role="search">${ico("search")}<input id="cfind" placeholder="Find in card…" aria-label="Find in this card" autocomplete="off" spellcheck="false"><kbd class="cf-key">${MOD} F</kbd><span class="cf-count" id="cfcount" aria-live="polite"></span><button class="icon-btn" id="cfprev" title="Previous match (Shift+Enter)" aria-label="Previous match">${ico("up")}</button><button class="icon-btn" id="cfnext" title="Next match (Enter)" aria-label="Next match">${ico("down")}</button><button class="icon-btn" id="cfclear" title="Clear (Esc)" aria-label="Clear search">${ico("x")}</button></div>
      <div class="paneltools">
        <button class="icon-btn ${isNew ? "hidden" : ""}" id="history" title="Version history" aria-label="Version history" ${found?.history.length ? "" : "disabled"}>${ico("history")}</button>
        <button class="icon-btn ${editing.pinned ? "on" : ""}" id="pin" title="Pin to top" aria-label="Pin card" aria-pressed="${editing.pinned}">${ico("pin")}</button>
        <button class="icon-btn" id="copy" title="${S().clipClear ? `Copy text (clipboard clears after ${S().clipClear}s)` : "Copy text"}" aria-label="Copy card text">${ico("copy")}</button>
        <button class="icon-btn ${isNew ? "hidden" : ""}" id="more" title="More actions" aria-label="More actions" aria-haspopup="menu">${ico("dots")}</button>
        <button class="icon-btn" id="close" aria-label="Close">${ico("x")}</button></div></header>
    <div class="panelbody" id="pbody">
      <div class="panel-notice" id="notice"></div>
      <div class="tplchips" id="tpl"></div>
      <input class="title" id="title" placeholder="Card title…" value="${esc(editing.title)}" ${viewOnly ? "readonly" : ""} aria-label="Card title">
      <div class="cardinfo" id="info"></div>
      <div class="cardfields" id="fields"></div>
      <div class="cardtools" id="tools"></div>
      <div class="bodywrap"><div class="body-mirror" id="mirror" aria-hidden="true"></div><textarea class="body" id="body" placeholder="Write notes, details, links, or anything to remember…" ${viewOnly ? "readonly" : ""} aria-label="Card notes">${esc(editing.body)}</textarea></div>
      <div class="note-view hidden" id="noteview"></div>
      <div class="options ${viewOnly ? "hidden" : ""}"><div class="field"><label>Card color</label><div class="swatches">${swatches}</div></div></div>
      <section class="attachments" aria-label="Attachments">
        <div class="attachhead"><span>${ico("clip")} Attachments <b class="acount hidden" id="acount"></b></span><button class="attachbtn ${viewOnly ? "hidden" : ""}" id="attach">${ico("plus")} Add files</button></div>
        <div class="files" id="files"></div>
      </section>
    </div>
    <footer class="panelbottom"><div><button class="danger ${viewOnly || isNew ? "hidden" : ""}" id="delete">${ico("trash")} Delete</button><span class="meta" id="meta"></span><span class="draftchip" id="draftchip"></span></div>
      <div><button class="secondary" id="cancel">${viewOnly ? "Close" : "Cancel"}</button>${viewOnly ? `<button class="primary" id="edit">${ico("edit")} Edit card</button>` : `<button class="primary" id="save">${ico("check")} ${isNew ? "Create card" : "Save card"}</button>`}</div></footer>
  </section>`;
  const q = s => wrap.querySelector(s);
  const pb = q("#pbody"), ta = q("#body");
  // The note box grows with its text, so the whole card scrolls as one page (no box scrolling inside the panel).
  const grow = () => { const keep = pb.scrollTop; ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; pb.scrollTop = keep; };
  let lastWidth = 0;
  const resizeWatch = new ResizeObserver(() => {
    if (!pb.isConnected) return resizeWatch.disconnect(); // card closed
    if (pb.clientWidth !== lastWidth) { lastWidth = pb.clientWidth; grow(); }
  });
  resizeWatch.observe(pb);
  const cache = opts.attCache || new Map(); // attachment → decrypted data URL (promise), kept while the card is open, also across View → Edit
  let closed = false;
  const cleanups = [];
  const ended = () => { // every way the panel closes ends here once (save, cancel, delete, View → Edit, lock)
    if (closed) return; closed = true; if (activeEditor?.ctx === ctx) activeEditor = null; resizeWatch.disconnect();
    cleanups.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  };
  // Switching to edit keeps your place: same scroll position and the same find match.
  const reopenEdit = (extra = {}) => { const f = finder.state(), top = pb.scrollTop; closeNow(); return openCard(cardId, false, true, { find: f.query, index: f.index, scrollTop: top, keepFind: true, attCache: cache, findState: f, ...extra }); };
  const closeNow = () => { ended(); const i = layers.findIndex(l => l.el === wrap); if (i >= 0) layers.splice(i, 1); wrap.remove(); };
  const layer = openLayer(wrap, {
    onClose: ended,
    dismiss: async () => {
      const dirty = isDirty();
      if (dirty && !await askToConfirm({ title: "Discard changes?", text: "This card has unsaved changes. Close without saving?", confirmLabel: "Discard" })) return;
      if (closed) return;
      closeLayer(wrap); renderCards(false); focusTileAfterClose(cardId);
      if (dirty && histReleaseDraft(ctx)) persist(); // only this panel's own draft: an older one it never restored stays
    }
  });
  wrap.addEventListener("mousedown", e => { if (e.target === wrap) layer.dismiss(); });
  let wasDirty = null;
  const meta = () => {
    q("#meta").textContent = `${words(editing.body)} words${found ? " · edited " + fmtDateTime(found.updated) : ""}`;
    const dirty = isDirty(); if (dirty === wasDirty) return; wasDirty = dirty;
    q("#dirty").classList.toggle("hidden", !dirty);
    const h = q("#history"); h.disabled = dirty || !found?.history.length; h.title = dirty ? SAVE_FIRST : "Version history";
  };
  const listeners = [];
  const ctx = {
    wrap, q, cardId, found, viewOnly, isNew, board: b, draftKey, opts,
    changed() { meta(); listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }, // call after changing `editing`
    onChange: fn => listeners.push(fn),
    onClose: fn => cleanups.push(fn),
    isDirty, isClosed: () => closed, grow, reopenEdit, close: closeNow,
    finder: null // set below
  };
  const commit = async (silent) => {
    ctx.committing = true; // F7: from here on lock() drafts nothing (the content is in the card)
    editing.title = editing.title.trim() || "Untitled card"; editing.updated = Date.now();
    // an existing card is found by id across boards (a toast action may have switched boardId); a new card goes to the panel's board
    const loc = isNew ? null : histFind(editing.id), cb = loc?.b || (data.boards.includes(b) ? b : board()), idx = cb.cards.findIndex(c => c.id === editing.id);
    if (idx < 0) cb.cards.unshift(editing); else { recordVersion(cb.cards[idx], editing); cb.cards[idx] = editing; }
    histReleaseDraft(ctx); // an older draft this panel doesn't own stays: the notice offers it next time
    return persist(silent || (isNew && ctx.quietCreate) ? "" : isNew ? "Card created" : "Card saved"); // O1: smart lists toast "Card created in <board>" themselves
  };
  activeEditor = {
    ctx, isDirty, draft: () => writeDraft(ctx),
    hasContent: () => !!(editing.title.trim() || editing.body.trim() || editing.attachments.length || editing.fields.some(f => f.value.trim()))
  };

  q("#close").onclick = q("#cancel").onclick = () => layer.dismiss();
  q("#title").oninput = e => { editing.title = e.target.value; ctx.changed(); };
  // Undoing a long paste moves the caret off-screen (the textarea itself never scrolls): bring it back into view.
  const revealCaret = () => {
    const probe = q("#mirror").cloneNode(false); probe.removeAttribute("id"); probe.className = "body-mirror"; probe.style.visibility = "hidden";
    probe.textContent = ta.value.slice(0, ta.selectionEnd); const mark = probe.appendChild(document.createElement("span")); mark.textContent = "​";
    ta.parentElement.appendChild(probe); const r = mark.getBoundingClientRect(); probe.remove();
    const p = pb.getBoundingClientRect(); if (r.top < p.top || r.bottom > p.bottom) pb.scrollTop += r.top - p.top - pb.clientHeight * 0.35;
  };
  ta.oninput = e => { editing.body = e.target.value; ctx.changed(); grow(); finder.refresh(); if (/^history/.test(e.inputType || "")) revealCaret(); };
  q("#copy").onclick = async () => { await window.atlas.copyText(cardCopyText(editing), S().clipClear); toast(S().clipClear ? `Copied · clipboard clears in ${S().clipClear}s` : "Copied"); };
  q("#pin").onclick = () => {
    editing.pinned = !editing.pinned; q("#pin").classList.toggle("on", editing.pinned); q("#pin").setAttribute("aria-pressed", editing.pinned);
    if (viewOnly && found) { found.pinned = editing.pinned; persist(editing.pinned ? "Pinned to top" : "Unpinned"); renderNav(); renderCards(false); } // view mode: pinning saves right away
    ctx.changed();
  };
  q("#history").onclick = () => { if (!isDirty()) showHistory(ctx); };
  q("#more").onclick = () => {
    const btn = q("#more"), r = btn.getBoundingClientRect(), dirty = isDirty(), lock = dirty ? { disabled: true, title: SAVE_FIRST } : {};
    showMenu([
      { label: "Export as Markdown…", icon: "download", run: () => showExport(editing, "md"), ...lock },
      { label: "Export as PDF…", icon: "file", run: () => showExport(editing, "pdf"), ...lock },
      { label: "Share securely…", icon: "send", run: () => showShare(editing), ...lock },
      ...(viewOnly ? [{ label: "Show source", icon: "note", run: () => showSource(ctx) }] : [])
    ], r.right - 210, r.bottom + 6, btn);
  };
  if (viewOnly) q("#edit").onclick = () => reopenEdit();
  else {
    const cdot = q("#cdot"), cInput = q("#customColor"), customSw = cInput?.parentElement;
    wrap.syncColor = () => { // marks the matching preset swatch, or the custom one
      const cur = String(editing.color || "").toUpperCase(); let preset = false;
      wrap.querySelectorAll("[data-color]").forEach(x => { const on = x.dataset.color.toUpperCase() === cur; preset = preset || on; x.classList.toggle("selected", on); });
      if (cdot) cdot.style.background = editing.color;
      if (customSw) { customSw.classList.toggle("selected", !preset); customSw.style.background = preset ? "" : editing.color; if (!preset && /^#[0-9a-f]{6}$/i.test(editing.color)) cInput.value = editing.color; }
    };
    wrap.querySelectorAll("[data-color]").forEach(el => el.onclick = () => { editing.color = el.dataset.color; wrap.syncColor(); ctx.changed(); });
    if (cInput) cInput.oninput = () => { editing.color = cInput.value; wrap.syncColor(); ctx.changed(); };
    q("#attach").onclick = pickFiles;
    const doSave = async () => {
      const btn = q("#save"); if (!btn || btn.disabled) return;
      btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Saving…`;
      if (await commit(false)) { if (closed) return; closeLayer(wrap); renderNav(); renderCards(false); focusTileAfterClose(editing.id); }
      else if (!closed) { btn.disabled = false; btn.innerHTML = `${ico("check")} ${isNew ? "Create card" : "Save card"}`; }
    };
    q("#save").onclick = doSave; wrap.doSave = doSave;
    // Delete with unsaved changes trashes what is on screen (deleteCard keeps the last saved content as a history version).
    if (!isNew) q("#delete").onclick = async () => { if (await deleteCard(histFind(cardId)?.b || board(), cardId, isDirty() ? { content: clone(editing) } : undefined)) { if (!closed) closeLayer(wrap); if (clearDraft(draftKey)) persist(); } };
    // drag & drop files anywhere on the panel (the overlay stays in view however far you've scrolled) + paste images;
    // text drags are left alone so they still work in the note, the title and the find box
    const panel = q(".panel"), hasFiles = e => !!e.dataTransfer?.types?.includes("Files");
    let dragDepth = 0;
    panel.addEventListener("dragenter", e => { if (hasFiles(e)) { dragDepth++; panel.classList.add("dropping"); } });
    panel.addEventListener("dragleave", e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; panel.classList.remove("dropping"); } });
    panel.addEventListener("dragover", e => { if (hasFiles(e)) { e.preventDefault(); panel.classList.add("dropping"); } });
    panel.addEventListener("drop", e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; panel.classList.remove("dropping"); readBrowserFiles([...(e.dataTransfer?.files || [])]); });
    wrap.addEventListener("paste", e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); readBrowserFiles(f); } });
  }

  /* attachments (F19): files live encrypted in the vault's attachment store; the card only keeps {id, name, size, mime} */
  const attURL = a => { // decrypted data URL of an image attachment, or null when its file is missing
    const key = a.id || a; if (cache.has(key)) return cache.get(key);
    const p = (async () => { const d = a.data || (a.id ? (await window.atlas.readAttachment(a.id))?.data : null); return d ? `data:${a.mime};base64,${d}` : null; })();
    cache.set(key, p); return p;
  };
  const isImage = a => /^image\/(png|jpeg|gif|webp)$/i.test(a.mime || "");
  const skippedText = list => list.map(x => typeof x === "string" ? x : `${x.name} (${x.reason === "too-large" ? "over 25 MB" : "couldn't be read"})`).join(", ");
  async function pickFiles() {
    const r = await window.atlas.pickFiles(); if (closed) return;
    addFiles(r?.files || []);
    if (r?.skipped?.length) toast("Skipped " + skippedText(r.skipped), "error");
    else if (r && r.ok === false && r.error) toast(r.error, "error");
  }
  function addFiles(list) {
    if (!list.length) return;
    for (const f of list) editing.attachments.push(f);
    drawFiles(); ctx.changed();
    if (!S().attachInfoSeen && data) showAttachInfo(); // F19: once, after the first attachment is ever added
  }
  async function readBrowserFiles(list) {
    const ok = list.filter(f => f.size <= MAX_ATTACH), bad = list.filter(f => f.size > MAX_ATTACH);
    if (bad.length) toast("Skipped " + skippedText(bad.map(f => ({ name: f.name, reason: "too-large" }))), "error");
    for (const f of ok) {
      let r;
      try { r = await window.atlas.storeAttachment(f.name || "pasted-image.png", f.type || "application/octet-stream", new Uint8Array(await f.arrayBuffer())); }
      catch (e) { r = { ok: false, error: e?.message || String(e) }; }
      if (closed) return;
      if (r?.ok) addFiles([r.att]); else toast(`Could not attach ${f.name || "the file"}: ${r?.error || "unknown error"}`, "error");
    }
  }
  async function download(a) {
    const r = a.data ? { ok: await window.atlas.saveFile(a.name, a.data) } : await window.atlas.saveAttachment(a.id, a.name);
    if (r?.ok) toast("Attachment saved"); else if (r?.error) toast(r.error === "missing" ? "This attachment's file is missing from the attachments folder." : "Could not save: " + r.error, "error");
  }
  function drawFiles() {
    const el = q("#files"), n = editing.attachments.length, had = el.contains(document.activeElement);
    const refocus = () => { if (had && !el.contains(document.activeElement)) (q("#dropzone") || el.querySelector("[data-download]") || q("#attach"))?.focus(); };
    q("#acount").textContent = n; q("#acount").classList.toggle("hidden", !n);
    if (!n) {
      el.innerHTML = viewOnly ? `<p class="noattach">No attachments.</p>` : `<button type="button" class="dropzone" id="dropzone">${ico("clip")}<span>Drop files here, paste an image, or <b>browse</b></span><small>Up to 25 MB per file · stored encrypted next to your vault</small></button>`;
      const dz = q("#dropzone"); if (dz) dz.onclick = pickFiles;
      refocus(); finder.refresh(); return;
    }
    const images = editing.attachments.filter(isImage);
    el.innerHTML = editing.attachments.map((f, i) => {
      const rm = viewOnly ? "" : `<button class="rm" data-remove="${i}" aria-label="Remove ${esc(f.name)}">Remove</button>`;
      const gone = f.id && missingAtts.has(f.id) ? ` <small class="att-missing">File missing</small>` : "";
      if (isImage(f)) return `<div class="attachment-image"><button class="image-open" data-image="${i}" aria-label="View ${esc(f.name)} full size"><img class="image-preview" data-att="${i}" alt="${esc(f.name)}"></button><div class="image-caption"><span class="name"><span data-fname="${esc(f.name)}">${esc(f.name)}</span> <small>${bytes(attSize(f))}</small></span><button data-download="${i}" aria-label="Download ${esc(f.name)}">Download</button>${rm}</div></div>`;
      return `<div class="file ${gone ? "missing" : ""}">${ico("file")}<span class="name" data-fname="${esc(f.name)}">${esc(f.name)}</span>${gone}<small>${bytes(attSize(f))}</small><button data-download="${i}" aria-label="Download ${esc(f.name)}">Download</button>${rm}</div>`;
    }).join("");
    el.querySelectorAll("img[data-att]").forEach(img => attURL(editing.attachments[+img.dataset.att]).then(u => {
      if (!img.isConnected) return;
      if (u) img.src = u; else img.closest(".attachment-image")?.classList.add("missing");
    }));
    el.querySelectorAll("[data-download]").forEach(b => b.onclick = () => download(editing.attachments[+b.dataset.download]));
    el.querySelectorAll("[data-remove]").forEach(b => b.onclick = () => { editing.attachments.splice(+b.dataset.remove, 1); drawFiles(); ctx.changed(); });
    el.querySelectorAll("[data-image]").forEach(b => b.onclick = () => showImage(images, images.indexOf(editing.attachments[+b.dataset.image]), attURL));
    refocus(); finder.refresh();
  }

  // feature hooks (see the list at the top of this section); a failing hook is logged and never breaks the panel
  const hook = (fn, ...a) => { try { return fn(ctx, ...a); } catch (e) { console.error(e); return null; } };
  let findView = null;
  if (viewOnly) { hook(wireCardInfo); hook(wireFields); findView = hook(wireNoteView); }
  else { hook(wireTemplates); hook(wireCardInfo); hook(wireFields); hook(wireNoteTools); }
  const finder = wireFind(wrap, { ta, pb, mirror: q("#mirror"), files: q("#files"), view: findView });
  ctx.finder = finder;
  wrap.find = finder.focus; wrap.findStep = finder.step;
  hook(wireDrafts);
  drawFiles(); meta(); grow();
  finder.start(opts, ctx); // scroll position, carried-over query and caret (wireFind, C2)
  (viewOnly ? q("#edit") : isNew ? q("#title") : ta)?.focus({ preventScroll: true });
  wrap.isEditor = true;
  return ctx;
}
// F19: the one-time "attachments live in a folder" dialog (after an upgrade of a vault with attachments, or the first attachment).
function showAttachInfo() {
  if (!data || S().attachInfoSeen) return Promise.resolve();
  data.settings.attachInfoSeen = true; save({ quiet: true });
  const folder = storeName || "the attachments folder";
  return new Promise(resolve => {
    const wrap = modal(`<h2>Where your attachments are kept</h2><p>Your attachments are kept in a folder next to your vault: “${esc(folder)}”. To move or back up your vault, copy the vault file and this folder together, or use Settings → Export encrypted backup.</p><div class="dialog-actions"><button class="secondary" id="aiShow">${ico("folder")} Show folder</button><button class="primary" id="aiOk">OK</button></div>`, { dismiss: () => { closeLayer(wrap); resolve(); } });
    wrap.querySelector("#aiShow").onclick = async () => { const r = await window.atlas.showStore(); if (r && !r.ok) toast(r.error || "Could not open the folder.", "error"); };
    wrap.querySelector("#aiOk").onclick = () => { closeLayer(wrap); resolve(); };
    wrap.querySelector("#aiOk").focus();
  });
}

/* ---------- find in card (C2) ----------
   Covers the note and attachment names in both modes. Highlights use the CSS Custom Highlight API ("find", "find-cur"), so
   the DOM never changes for them: in edit mode (and Show source) the ranges lie over the mirror, ONE text node with the note's
   text behind the transparent textarea (so it wraps exactly like the textarea); in view mode over the formatted note, through
   the target wireNoteView returns (matches in hidden redactions count; the current one is revealed while current). Counts stop
   at 10,000 ("10,000+") and only the matches around the current one are painted, so dense queries stay fast. */
function wireFind(wrap, { ta, pb, mirror, files, view }) {
  const el = s => wrap.querySelector(s);
  const box = el("#cfwrap"), input = el("#cfind"), count = el("#cfcount"), prev = el("#cfprev"), next = el("#cfnext");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const BIG = 30000, CAP = 10000, WIN = 1000, HEAVY = 1000;
  // The visible count changes while you type in the note, so it is not the live region: a hidden one speaks on query/step changes.
  const say = document.createElement("span"); say.className = "cf-live"; say.setAttribute("aria-live", "polite"); box.append(say);
  count.removeAttribute("aria-live"); count.setAttribute("aria-hidden", "true");
  let body = [], atts = [], over = false, cur = -1, lo = 0, hi = 0, timer = 0, pending = null, mirrorText = null, hl = null, hlCur = null, closed = false;
  const html = () => !!view && !view.source; // the formatted view is showing (not Show source, not edit mode)
  const total = () => body.length / 2 + atts.length;
  const setMirror = t => { if (mirrorText !== t) { mirror.textContent = t; mirrorText = t; } };
  const mk = (node, s, e, liveRange) => { if (!liveRange) return new StaticRange({ startContainer: node, startOffset: s, endContainer: node, endOffset: e }); const r = document.createRange(); r.setStart(node, s); r.setEnd(node, e); return r; };
  function search() { // body: [s, e, s, e, ...] in the note (raw offsets, or offsets in view.text); atts: [{node, s, e}]
    const q = input.value; body = []; atts = []; over = false;
    if (!q.trim()) return;
    let re; try { re = new RegExp(escRe(q), "giu"); } catch { return; }
    const hay = html() ? view.text : ta.value;
    for (let m; (m = re.exec(hay));) { if (!m[0]) { re.lastIndex++; continue; } if (body.length >= CAP * 2) { over = true; return; } body.push(m.index, m.index + m[0].length); }
    for (const n of files.querySelectorAll("[data-fname]")) {
      const node = n.firstChild; if (node?.nodeType !== 3) continue;
      re.lastIndex = 0;
      for (let m; (m = re.exec(node.data));) { if (!m[0]) { re.lastIndex++; continue; } if (total() >= CAP) { over = true; return; } atts.push({ node, s: m.index, e: m.index + m[0].length }); }
    }
  }
  function rangeAt(i, liveRange) {
    const nb = body.length / 2;
    if (i < 0) return null;
    if (i < nb) {
      if (html()) return view.range(body[2 * i], body[2 * i + 1], liveRange);
      const node = mirror.firstChild; return node ? mk(node, body[2 * i], body[2 * i + 1], liveRange) : null;
    }
    const a = atts[i - nb]; return a?.node.isConnected ? mk(a.node, a.s, a.e, liveRange) : null;
  }
  const own = (name, h) => { if (CSS.highlights.get(name) === h) CSS.highlights.delete(name); };
  function clearMarks() { own("find", hl); own("find-cur", hlCur); hl = hlCur = null; setMirror(""); if (view) { view.current(null); view.outline([]); } }
  function paint() {
    const n = total(), nb = body.length / 2;
    if (!n) return clearMarks();
    if (!html()) setMirror(nb ? ta.value : "");
    lo = Math.max(0, Math.min(cur - WIN, n - 2 * WIN)); hi = Math.min(n, lo + 2 * WIN);
    if (html()) {
      view.current(cur < nb ? body[2 * cur] : null, cur < nb ? body[2 * cur + 1] : null);
      const others = []; for (let i = lo; i < Math.min(hi, nb); i++) if (i !== cur) others.push([body[2 * i], body[2 * i + 1]]);
      view.outline(others);
    }
    const h = new Highlight(); for (let i = lo; i < hi; i++) { const r = rangeAt(i); if (r) h.add(r); }
    own("find", hl); hl = h; CSS.highlights.set("find", h);
    paintCur();
  }
  function paintCur() {
    const r = rangeAt(cur); own("find-cur", hlCur); hlCur = null;
    if (r) { hlCur = new Highlight(r); hlCur.priority = 1; CSS.highlights.set("find-cur", hlCur); }
  }
  // Scroll the current match into view (both axes) when it is outside the panel's margins.
  function reveal(how) {
    const r = rangeAt(cur, true); if (!r) return;
    const rc = r.getBoundingClientRect(), p = pb.getBoundingClientRect(), margin = 56;
    if (!rc.width && !rc.height && !rc.top) return;
    let top = null, left = null;
    if (rc.top < p.top + margin || rc.bottom > p.bottom - margin) top = pb.scrollTop + rc.top - p.top - pb.clientHeight * 0.35;
    if (rc.right > p.left + pb.clientWidth - 8 || rc.left < p.left) left = Math.max(0, pb.scrollLeft + rc.left - p.left - 24);
    if (top != null || left != null) pb.scrollTo({ top: top ?? pb.scrollTop, left: left ?? pb.scrollLeft, behavior: how === "instant" || reduceMotion.matches ? "auto" : "smooth" });
  }
  // select: true selects the match in the note, "caret" puts the cursor right after it, false leaves the cursor alone.
  function show({ scroll = false, select = false, announce = false } = {}) {
    const active = !!input.value.trim(), n = total(), nb = body.length / 2;
    box.classList.toggle("active", !!input.value);
    const t = !active ? "" : n ? `${cur + 1}/${over ? "10,000+" : n}` : "No results";
    if (count.textContent !== t) count.textContent = t;
    count.classList.toggle("none", active && !n);
    prev.disabled = next.disabled = !n;
    if (announce) { const s = !active ? "" : n ? `${cur + 1} of ${over ? "more than 10,000" : n}` : "No results"; if (say.textContent !== s) say.textContent = s; }
    if (cur < 0) return;
    if (select && cur < nb && !html()) { try { ta.setSelectionRange(select === "caret" ? body[2 * cur + 1] : body[2 * cur], body[2 * cur + 1]); } catch { /* ignore */ } }
    if (scroll) reveal(scroll);
  }
  function run(o = {}) {
    const { keep = false, index = 0, scroll = true, select = true, quiet = false } = o;
    clearTimeout(timer); pending = null; mirror.classList.remove("stale");
    const old = cur; search();
    const n = total(); cur = n ? Math.min(Math.max(keep ? old : index, 0), n - 1) : -1;
    paint(); show({ scroll, select, announce: !quiet });
  }
  const later = (o, ms) => { clearTimeout(timer); pending = o; timer = setTimeout(() => run(o), ms); };
  const flush = () => { const o = pending; if (o) run(o); return o; };
  const big = () => (html() ? view.text.length : ta.value.length) > BIG;
  function step(d) {
    const o = flush(); if (o && !o.keep) return; // a new query was still waiting: jumping to its first match is this step
    const n = total(); if (!n) return;
    cur = (cur + d + n) % n;
    if (html() || cur < lo || cur >= hi) paint(); else paintCur();
    show({ scroll: true, select: true, announce: true });
  }
  const clear = () => { input.value = ""; run({ scroll: false, select: false }); };
  const focusNote = () => (view ? view.focus() : ta.focus({ preventScroll: true }));
  const onQuery = () => { if (big()) later({}, 120); else run(); };
  input.addEventListener("input", e => { if (!e.isComposing) onQuery(); }); // during IME composition, search once it is committed
  input.addEventListener("compositionend", onQuery);
  input.addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return; // Enter that confirms IME input (e.g. Japanese) belongs to the IME
    if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  });
  // Esc anywhere in the bar (input or its buttons): first clears the search, then goes back to the note; the card stays open.
  box.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
    e.preventDefault(); e.stopPropagation();
    if (input.value) { clear(); input.focus(); } else focusNote();
  });
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  el("#cfclear").onclick = () => { clear(); input.focus(); };
  if (view) {
    view.repaint = () => { if (!closed && total()) { paint(); show(); } }; // a redaction was shown or hidden
    view.onswitch = () => { if (!closed) { clearMarks(); run({ keep: true, scroll: false, select: false, quiet: true }); } }; // Show source toggled
  }
  const yOf = r => (r ? r.getBoundingClientRect().top - pb.getBoundingClientRect().top : null);
  const caretY = off => { // where offset `off` of the note sits, measured on a hidden copy of the mirror
    const probe = mirror.cloneNode(false); probe.removeAttribute("id"); probe.className = "body-mirror"; probe.style.visibility = "hidden";
    probe.textContent = ta.value.slice(0, off); const mark = probe.appendChild(document.createElement("span")); mark.textContent = "​";
    ta.parentElement.appendChild(probe); const y = mark.getBoundingClientRect().top - pb.getBoundingClientRect().top; probe.remove(); return y;
  };
  const lineStart = (t, line) => { let at = 0; for (let k = 0; k < line && at >= 0; k++) { at = t.indexOf("\n", at); if (at >= 0) at++; } return at < 0 ? t.length : at; };
  const destroy = () => { closed = true; clearTimeout(timer); pending = null; own("find", hl); own("find-cur", hlCur); hl = hlCur = null; setMirror(""); };
  show();
  return {
    step,
    focus: () => { input.focus(); input.select(); },
    refresh() { // the note text or the attachments changed: repaint without moving the cursor or announcing
      if (closed) return;
      if (!input.value.trim()) { if (hl) clearMarks(); return; }
      if (pending && !pending.keep) return; // a new query is about to be painted anyway
      if (!((!html() && ta.value.length > BIG) || total() > HEAVY)) return run({ keep: true, scroll: false, select: false, quiet: true });
      if (!html()) mirror.classList.add("stale"); // hide highlights that no longer line up until typing pauses
      later({ keep: true, scroll: false, select: false, quiet: true }, 150);
    },
    set: (query, o) => { input.value = query || ""; run(o); return total(); },
    // Where the user is, for View → Edit: the query, the current match as an index among the raw note's matches (+ attachments),
    // and an anchor (the caret offset after the match, or the first visible line) with its height in the panel.
    state() {
      flush();
      const q = input.value, nb = body.length / 2, st = { query: q, index: cur };
      if (cur >= 0 && cur < nb) {
        st.y = yOf(rangeAt(cur, true));
        if (!html()) st.caret = body[2 * cur + 1];
        else {
          st.caret = view.raw(body[2 * cur + 1] - 1) + 1;
          const raw = findRanges(view.body, q), i = raw.findIndex(r => r[1] >= st.caret);
          st.index = Math.min(CAP - 1, i < 0 ? raw.length - 1 : i);
        }
      } else if (cur >= nb && html()) st.index = Math.min(CAP, findRanges(view.body, q).length) + (cur - nb);
      else if (cur < 0 && html()) st.anchor = view.anchor();
      else if (cur < 0 && view) { // Show source: the first visible line of the read-only textarea
        const tr = ta.getBoundingClientRect(), cp = document.caretPositionFromPoint?.(tr.left + 10, Math.max(pb.getBoundingClientRect().top, tr.top) + 20);
        if (cp?.offsetNode === ta) { const line = ta.value.slice(0, cp.offset).split("\n").length - 1; st.anchor = { line, y: caretY(lineStart(ta.value, line)) }; }
      }
      // no match and the top of the card (or of the note) is in view: Edit opens at the top, title visible
      if (cur < 0 && (pb.scrollTop === 0 || (st.anchor?.line === 0 && st.anchor.y >= 0))) st.atTop = true;
      return st;
    },
    // Called once by openCard after the panel is built: restores the scroll position, the carried-over query and the caret.
    start(opts, ctx) {
      ctx.onClose(destroy);
      const f = opts.findState || null, editable = !view && !ta.readOnly;
      if (opts.scrollTop != null && !f) pb.scrollTop = opts.scrollTop;
      const place = () => {
        if (closed) return;
        const nb = body.length / 2;
        if (cur >= 0 && cur < nb) { // a note match: caret right after it, at the height it had in the view
          if (editable) { try { ta.setSelectionRange(body[2 * cur + 1], body[2 * cur + 1]); } catch { /* ignore */ } }
          if (f?.y != null) { const y = yOf(rangeAt(cur, true)); if (y != null) pb.scrollTop += y - f.y; }
          if (f || opts.scrollTop == null) reveal("instant");
        } else if (cur >= nb) reveal("instant"); // an attachment name: keep it in view
        else if (editable && f?.atTop) { pb.scrollTop = 0; ta.setSelectionRange(0, 0); }
        else if (editable && f?.anchor) { // no note match: keep the first visible line, and put the caret there
          const off = lineStart(ta.value, f.anchor.line); pb.scrollTop += caretY(off) - f.anchor.y; ta.setSelectionRange(off, off);
        } else if (editable && pb.scrollTop > 0) {
          const tr = ta.getBoundingClientRect(), cp = document.caretPositionFromPoint?.(tr.left + 10, Math.max(pb.getBoundingClientRect().top, tr.top) + 20);
          if (cp?.offsetNode === ta) ta.setSelectionRange(cp.offset, cp.offset);
        }
      };
      if (!opts.find) return place();
      const go = () => {
        if (closed) return;
        input.value = opts.find; run({ index: opts.index || 0, scroll: false, select: false, quiet: true });
        if (!total() && !opts.keepFind) { input.value = ""; run({ scroll: false, select: false, quiet: true }); } // matched only the title or board
        place();
      };
      if (!f && big()) { input.value = opts.find; box.classList.add("active"); requestAnimationFrame(() => setTimeout(go, 0)); } // big note: show the panel first
      else go();
    }
  };
}
function showImage(items, pos, load) { // items: image attachments, load(att) → Promise<data URL | null>
  const overlay = document.createElement("div"); overlay.className = "lightbox";
  const draw = () => {
    const f = items[pos], at = pos, refocus = overlay.contains(document.activeElement) ? document.activeElement.className : "lightbox-btn close";
    overlay.innerHTML = `<button class="lightbox-btn close" aria-label="Close">${ico("x")}</button>${items.length > 1 ? `<button class="lightbox-btn prev" aria-label="Previous">${ico("left")}</button><button class="lightbox-btn next" aria-label="Next">${ico("right")}</button>` : ""}<div class="lightbox-content"><img alt="${esc(f.name)}"><div>${esc(f.name)} · ${pos + 1}/${items.length}</div></div>`;
    const img = overlay.querySelector("img");
    load(f).then(u => { if (at !== pos || !img.isConnected) return; if (u) img.src = u; else img.replaceWith(Object.assign(document.createElement("p"), { className: "lightbox-missing", textContent: "This attachment's file is missing." })); });
    overlay.querySelector(".close").onclick = () => closeLayer(overlay);
    overlay.querySelector(".prev")?.addEventListener("click", () => { pos = (pos + items.length - 1) % items.length; draw(); });
    overlay.querySelector(".next")?.addEventListener("click", () => { pos = (pos + 1) % items.length; draw(); });
    (overlay.querySelector("." + refocus.trim().split(/\s+/).join(".")) || overlay.querySelector(".close")).focus();
  };
  overlay.addEventListener("mousedown", e => { if (e.target === overlay) closeLayer(overlay); });
  overlay._nav = d => { pos = (pos + d + items.length) % items.length; draw(); };
  openLayer(overlay); draw();
}

/* ---------- settings / password / shortcuts ----------
   Settings: 760 px dialog, left rail (General · Locking · Privacy · Vault), fixed header and footer; every pane fits 900×650.
   Switches are role="switch" buttons, segmented controls role="radiogroup" with arrow keys; both labelled by the row title
   and described by the help text. */
let settingsPane = "general";
function showSettings() {
  const s = S();
  const seg = (key, opts) => `<div class="seg" data-seg="${key}" role="radiogroup" aria-labelledby="st-${key}">${opts.map(([v, l, ic]) => { const on = String(s[key]) === String(v); return `<button type="button" role="radio" data-v="${esc(v)}" class="${on ? "on" : ""}" aria-checked="${on}" tabindex="${on ? 0 : -1}">${ic ? ico(ic) : ""}${esc(l)}</button>`; }).join("")}</div>`;
  const sw = key => `<button type="button" class="switch" role="switch" data-sw="${key}" aria-checked="${!!s[key]}" aria-labelledby="st-${key}" aria-describedby="sh-${key}"><i></i></button>`;
  const row = (key, title, help, control, extra = "") => `<div class="set-row"><div class="set-text"><b id="st-${key}">${esc(title)}</b>${help ? `<small id="sh-${key}">${esc(help)}</small>` : ""}${extra}</div>${control}</div>`;
  const btn = (id, icon, label, labelledby) => `<button type="button" class="secondary" id="${id}" ${labelledby ? `aria-describedby="${labelledby}"` : ""}>${ico(icon)} ${esc(label)}</button>`;
  const panes = {
    general: ["General", "sliders", [
      row("theme", "Theme", "", seg("theme", [["system", "Auto", "auto"], ["light", "Light", "sun"], ["dark", "Dark", "moon"]])),
      row("formatted", "Formatted notes", "Show headings, bold text, links and checklists when viewing a card.", sw("formatted")),
      row("totp", "2FA codes", "Show one-time codes for 2FA secrets you save. Keeping 2FA secrets next to passwords means one vault holds both factors.", sw("totp")),
      row("dueSoonDays", "Show cards as due soon", "How far ahead a due date counts as due soon.", seg("dueSoonDays", DUE_SOON_CHOICES.map(d => [d, d + " days"])))]],
    locking: ["Locking", "lock", [
      row("autoLockMin", "Auto-lock", "Lock the vault after you stop using it.", seg("autoLockMin", [[0, "Off"], [1, "1 min"], [5, "5 min"], [15, "15 min"], [30, "30 min"]])),
      row("lockOnMinimize", "Lock when minimized", "Locks as soon as the window is hidden.", sw("lockOnMinimize")),
      row("lockOnSleep", MAC ? "Lock when the screen locks or the Mac sleeps" : "Lock when Windows locks or the PC sleeps", "Unsaved edits are kept as an encrypted draft.", sw("lockOnSleep")),
      row("panicKey", "Panic hotkey", "Locks and minimizes instantly, even when RedactPad is in the background.", seg("panicKey", PANIC_KEYS.map(k => [k, k ? keyLabel(k) : "Off"])), `<small class="set-warn" id="panicwarn" role="status">${esc(panicWarning)}</small>`)]],
    privacy: ["Privacy", "eyeOff", [
      row("privacy", "Privacy mode", `Blur card titles and lists until you point at them (${MOD}+Shift+H).`, sw("privacy")),
      row("blurOnBlur", "Blur when window loses focus", "Hides the screen when you switch to another app.", sw("blurOnBlur")),
      row("protect", "Block screen capture", "Screenshots and screen sharing show a blank window.", sw("protect")),
      row("clipClear", "Clear copied text after", "Passwords and codes are always cleared after 30 seconds at most. Windows clipboard history (Win+V) keeps its own copy.", seg("clipClear", [[0, "Never"], [10, "10s"], [20, "20s"], [60, "60s"]]))]],
    vault: ["Vault", "shield", [
      row("chpw", "Change password", "Re-encrypts your vault with a new password.", btn("chpw", "key", "Change", "sh-chpw")),
      row("bk", "Export encrypted backup", "A folder with your vault file and its attachments, to keep somewhere safe.", btn("bk", "download", "Export", "sh-bk")),
      row("daily", "Daily backups", "The last 7 days you used RedactPad are kept in the folder next to your vault. Deleted notes stay in these backups for up to 7 days.", `<span class="set-btns">${btn("bkrestore", "history", "Restore…", "sh-daily")}${btn("bkdir", "folder", "Show folder", "sh-daily")}</span>`),
      row("health", "Password health", "Find weak, reused and old passwords.", btn("health", "shieldCheck", "Check", "sh-health")),
      row("imp", "Import", "Passwords from CSV, notes from text files, or a shared card.", btn("imp", "upload", "Import", "sh-imp")),
      row("misc", "Keyboard shortcuts and about", "", `<span class="set-btns">${btn("sc", "keyboard", "Shortcuts")}${btn("ab", "info", "About")}</span>`)]]
  };
  if (!panes[settingsPane]) settingsPane = "general";
  const wrap = modal(`<header class="set-head"><h2 id="set-title">Settings</h2><p>Stored inside your encrypted vault, so they travel with it.</p></header>
  <div class="set-main"><div class="set-rail" role="tablist" aria-orientation="vertical" aria-label="Settings sections">${Object.entries(panes).map(([id, [label, icon]]) => `<button type="button" role="tab" id="tab-${id}" aria-controls="pane-${id}" aria-selected="${id === settingsPane}" tabindex="${id === settingsPane ? 0 : -1}" data-pane="${id}">${ico(icon)}${esc(label)}</button>`).join("")}</div>
  ${Object.entries(panes).map(([id, [, , rows]]) => `<div class="set-pane" role="tabpanel" id="pane-${id}" aria-labelledby="tab-${id}" ${id === settingsPane ? "" : "hidden"}>${rows.join("")}</div>`).join("")}</div>
  <footer class="set-foot"><span class="meta" id="ver"></span><button class="primary" id="done">Done</button></footer>`, { cls: "settings-modal", dialogCls: "settings" });
  const dlg = wrap.querySelector(".dialog"); dlg.setAttribute("aria-labelledby", "set-title");
  window.atlas.version().then(v => { const e = wrap.querySelector("#ver"); if (e) { e.textContent = "RedactPad v" + v + (vaultPath ? " · " + vaultPath : ""); e.title = e.textContent; } });
  const changed = () => { lastActive = Date.now(); renderNav(); renderCards(false); };
  // rail
  const tabs = [...wrap.querySelectorAll("[role=tab]")];
  const pick = (t, focus) => {
    settingsPane = t.dataset.pane;
    tabs.forEach(x => { const on = x === t; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; wrap.querySelector("#pane-" + x.dataset.pane).hidden = !on; });
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => pick(t);
    t.onkeydown = e => { const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key]; if (j != null) { e.preventDefault(); pick(tabs[(j + tabs.length) % tabs.length], true); } };
  });
  // segmented controls: radiogroups with roving tabindex and arrow keys
  wrap.querySelectorAll("[data-seg]").forEach(g => {
    const opts = [...g.querySelectorAll("[role=radio]")], key = g.dataset.seg;
    const choose = (b, focus) => {
      opts.forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", on); x.tabIndex = on ? 0 : -1; });
      if (focus) b.focus();
      setSetting(key, typeof DEFAULT_SETTINGS[key] === "number" ? +b.dataset.v : b.dataset.v); changed();
    };
    opts.forEach((b, i) => {
      b.onclick = () => choose(b);
      b.onkeydown = e => { const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: opts.length - 1 }[e.key]; if (j != null) { e.preventDefault(); choose(opts[(j + opts.length) % opts.length], true); } };
    });
  });
  wrap.querySelectorAll("[data-sw]").forEach(b => b.onclick = () => { const on = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", on); setSetting(b.dataset.sw, on); changed(); });
  const go = (id, fn) => { wrap.querySelector(id).onclick = () => { closeLayer(wrap); fn(); }; };
  wrap.querySelector("#done").onclick = () => closeLayer(wrap);
  go("#chpw", () => showChangePassword()); go("#sc", () => showShortcuts()); go("#ab", () => showAbout()); go("#health", () => showPasswordHealth()); go("#imp", () => showImport()); go("#bkrestore", () => showRestoreBackups());
  wrap.querySelector("#bk").onclick = async () => {
    const b = wrap.querySelector("#bk"), e = epoch; b.disabled = true; b.innerHTML = `<span class="spinner dark"></span> Exporting…`;
    const stop = watchProgress("export", p => { if (b.isConnected) b.innerHTML = `<span class="spinner dark"></span> Exporting… ${pct(p)}%`; });
    const r = await window.atlas.exportBackup(); stop();
    if (b.isConnected) { b.disabled = false; b.innerHTML = `${ico("download")} Export`; }
    if (!live(e)) return;
    if (r?.ok) toast(`Backup saved to “${String(r.folder || "").split(/[\\/]/).filter(Boolean).pop() || "the folder you chose"}”`);
    else if (!r?.canceled) toast("Backup failed: " + (r?.error || "unknown error"), "error");
  };
  wrap.querySelector("#bkdir").onclick = async () => { const r = await window.atlas.showBackups(); if (!r?.ok) toast(r?.error || "Could not open the backups folder.", "error"); };
  wrap.querySelector(`#tab-${settingsPane}`).focus({ preventScroll: true });
}
function showChangePassword() {
  const wrap = modal(`<h2>Change password</h2><p>Your notes are re-encrypted with the new password. There is no way to recover it if forgotten.</p><label class="dialog-label" for="op">Current password</label><input type="password" id="op" autocomplete="off"><label class="dialog-label" for="np">New password</label><input type="password" id="np" autocomplete="off">${strengthHTML()}<label class="dialog-label" for="np2">Confirm new password</label><input type="password" id="np2" autocomplete="off"><div class="dialog-error" id="pwerr"></div><div class="dialog-actions"><button class="secondary" id="pc">Cancel</button><button class="primary" id="pg">Change password</button></div>`);
  wireStrength(wrap.querySelector("#np"), wrap);
  const err = t => { wrap.querySelector("#pwerr").textContent = t; };
  wrap.querySelector("#pc").onclick = () => closeLayer(wrap);
  const go = async () => {
    const o = wrap.querySelector("#op").value, n = wrap.querySelector("#np").value;
    if (n.length < 10) return err("Use at least 10 characters for the new password.");
    if (n !== wrap.querySelector("#np2").value) return err("New passwords do not match.");
    const btn = wrap.querySelector("#pg"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Re-encrypting…`;
    const r = await window.atlas.changePassword(o, n, data);
    if (!r.ok) { btn.disabled = false; btn.textContent = "Change password"; return err(r.error); }
    closeLayer(wrap); toast("Password changed");
  };
  wrap.querySelector("#pg").onclick = go;
  wrap.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
}

function showAbout() {
  const wrap = modal(`<div class="about">
    <img src="../assets/redactpad-icon.png" alt="">
    <div class="wordmark">Redact<span>Pad</span></div>
    <p class="tagline">Encrypted notes. Offline by design.</p>
    <span class="ver-pill" id="aver">v…</span>
    <div class="about-card">
      <div><small>DEVELOPED BY</small><b>Nazrul Islam Jibon</b></div>
      <button class="secondary" id="site">${ico("globe")} justjibon.com</button>
    </div>
    <ul class="about-facts">
      <li>${ico("lock")} AES-256-GCM encryption with a scrypt-derived key</li>
      <li>${ico("shield")} 100% offline — no accounts, no servers, no tracking</li>
      <li>${ico("folder")} Your vault file and its folder stay on your computer.</li>
    </ul>
    <p class="meta">© ${new Date().getFullYear()} Nazrul Islam Jibon. All rights reserved.</p>
    <div class="dialog-actions" style="justify-content:center;margin-top:16px"><button class="secondary" id="ash">${ico("keyboard")} Shortcuts</button><button class="primary" id="aok">Close</button></div>
  </div>`);
  window.atlas.version().then(v => { const e = wrap.querySelector("#aver"); if (e) e.textContent = "Version " + v; });
  wrap.querySelector("#site").onclick = () => window.atlas.openSite();
  wrap.querySelector("#ash").onclick = () => { closeLayer(wrap); showShortcuts(); };
  wrap.querySelector("#aok").onclick = () => closeLayer(wrap);
}
function showShortcuts() {
  const panic = S().panicKey ? keyLabel(S().panicKey).replace(/\+/g, " ") : "";
  const rows = [["New card", `${MOD} N`], ["Jump to a card or board", `${MOD} K`], ["Search all boards / find in an open card", `${MOD} F`], ["Next / previous match", "Enter|Shift Enter|F3|Shift F3"],
    ["Save card (in editor)", `${MOD} S`], ["Redact selected text (in editor)", `${MOD} Shift R`], ["Undo the last delete", `${MOD} Z`], ["Focus the newest notification", "F6"],
    ["Lock vault", `${MOD} L`], ["Panic: lock and minimize", panic || "-"], ["Settings", `${MOD} ,`], ["Toggle privacy mode", `${MOD} Shift H`],
    ["Close dialog / panel", "Esc"], ["This list", "?"]];
  const keys = k => k === "-" ? `<span class="sc-off">Not set</span>` : k.split("|").map(g => g.split(" ").map(x => `<kbd>${esc(x)}</kbd>`).join("")).join(`<span class="sc-or">/</span>`);
  const wrap = modal(`<h2>Keyboard shortcuts</h2><p>Right-click a card (or press the menu key) for more actions.</p><div class="sc-list">${rows.map(([l, k]) => `<div class="sc"><span>${esc(l)}</span><span>${keys(k)}</span></div>`).join("")}</div><div class="dialog-actions"><button class="primary" id="ok">Close</button></div>`, { cls: "shortcuts", dialogCls: "sc-dialog" });
  wrap.querySelector(".dialog").scrollTop = 0;
  wrap.querySelector("#ok").onclick = () => closeLayer(wrap);
}

/* ---------- password helpers ---------- */
function strengthScore(p) {
  if (!p) return 0;
  let s = Math.min(p.length, 20) * 3.5;
  s += [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length * 6;
  if (new Set(p).size < p.length / 2) s -= 15;
  return Math.max(0, Math.min(100, s));
}
const strengthHTML = () => `<div class="strength" style="margin-top:8px"><div class="strength-bar"><i></i></div><small>Use 10+ characters; a long phrase works best.</small></div>`;
function wireStrength(input, root) {
  const bar = root.querySelector(".strength-bar i"), label = root.querySelector(".strength small");
  const COLOR = { Weak: "#e5646e", Fair: "#e6a23c", Good: "#6ab04c", Strong: "#2f8a57" };
  const upd = () => { const s = strengthScore(input.value), l = strengthLabel(s); bar.style.width = s + "%"; bar.style.background = COLOR[l]; label.textContent = !input.value ? "Use 10+ characters; a long phrase works best." : l; };
  input.addEventListener("input", upd); upd();
}
function generatePassword(len = 20) {
  const set = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+";
  const r = new Uint32Array(len); crypto.getRandomValues(r);
  return [...r].map(n => set[n % set.length]).join("");
}

/* ---------- gate / lock ---------- */
const OPEN_ERRORS = {
  password: "Could not unlock this vault. Check your password and try again.",
  damaged: "This vault file is damaged and no backup could be opened.",
  newer: "This file was made by a newer or unknown version of RedactPad.",
  backup: "This is a daily backup. Open your vault, then use Settings → Daily backups → Restore.",
  readonly: "RedactPad 2.0 needs to update this vault but can't write to this folder. Copy the vault to a folder you can change, then try again.",
  notvault: "This file isn't a RedactPad vault.",
  space: "There isn't enough free space on this drive to upgrade the vault.",
  io: "Could not read the vault file."
};
// The message for a failed openVault/createVault: main's sentence for codes whose text carries details (space, io), else ours.
// "locked": a lock request (sleep, lock screen, panic) cancelled the unlock; say why, as the gate does after a lock.
const openError = r => r?.code === "locked" ? lockedMessage() : ((r?.code === "space" || r?.code === "io" || !OPEN_ERRORS[r?.code]) && r?.error) || OPEN_ERRORS[r?.code] || "Could not open this vault.";
function gate(message, isInfo = false) {
  document.body.classList.remove("privacy", "away", "locking");
  document.documentElement.dataset.theme = darkMQ.matches ? "dark" : "light";
  // First run: "Create a new vault" leads. Once a vault has been opened on this computer, "I already have…" leads.
  let used = false; try { used = localStorage.getItem("rp.hasVault") === "1"; } catch { /* no storage: first-run order */ }
  const newBtn = `<button class="${used ? "secondary" : "primary"}" id="chooseNew">${ico("plus")} Create a new vault</button>`;
  const openBtn = `<button class="${used ? "primary" : "secondary"}" id="chooseExisting">${ico("lock")} I already have an encrypted vault</button>`;
  $("#app").innerHTML = `<div class="gate"><div class="gatebox" id="gatebox"><div class="gate-mark"><img src="../assets/redactpad-icon.png" alt=""><div class="wordmark">Redact<span>Pad</span></div><p class="tagline">Encrypted notes. Offline by design.</p></div><div class="gate-step" id="step">${used ? openBtn + newBtn : newBtn + openBtn}<div class="gate-portable" id="portable"></div><p class="hint">Choose the option that matches your situation. RedactPad runs offline and keeps the encrypted vault in the folder you select.</p></div><div id="gateerror" class="${isInfo ? "info" : ""}" role="status">${esc(message || "")}</div><div class="gate-note">Made by <button class="linkbtn" id="gateAbout">Nazrul Islam Jibon</button> · <button class="linkbtn" id="gateSite">justjibon.com</button></div></div></div>`;
  const err = (t, shake) => { const e = $("#gateerror"); e.className = ""; e.textContent = t; if (shake) { const b = $("#gatebox"); b.classList.remove("shake"); void b.offsetWidth; b.classList.add("shake"); } };
  const pwField = (id, ph) => `<div class="field-pw"><input type="password" id="${id}" placeholder="${ph}" aria-label="${ph}" autocomplete="off"><span class="pw-tools"><button type="button" class="icon-btn" data-reveal="${id}" aria-label="Show password" title="Show password">${ico("eye")}</button></span></div>`;
  async function chooseVault(wantExisting, picked) {
    const file = picked || await window.atlas.chooseVault(wantExisting); if (!file) return;
    vaultPath = file; const exists = await window.atlas.vaultExists(file);
    if (wantExisting && !exists) return err("No encrypted vault was selected. Choose an existing .enc file, or create a new vault.");
    if (!wantExisting && exists) return err("A vault already exists there. Choose “I already have an encrypted vault” to unlock it, or select another location.");
    err("");
    $("#step").innerHTML = `<p class="path">${esc(vaultPath)}</p><h2>${exists ? "Unlock your vault" : "Create your vault"}</h2>${pwField("pw", exists ? "Vault password" : "Create a strong password")}${exists ? "" : pwField("pw2", "Confirm password") + strengthHTML()}<button class="primary" id="go">${exists ? "Unlock" : "Create encrypted vault"}</button><button class="secondary" id="back">Back</button><p class="hint">Password is never sent anywhere. Keep it safe: it cannot be recovered if forgotten.</p>`;
    if (!exists) {
      wireStrength($("#pw"), $("#step"));
      const tools = document.querySelector('[data-reveal="pw"]').parentElement;
      tools.insertAdjacentHTML("afterbegin", `<button type="button" class="icon-btn" id="gen" aria-label="Generate password" title="Generate a strong password">${ico("refresh")}</button>`);
      $("#gen").onclick = () => { const p = generatePassword(); $("#pw").value = p; $("#pw2").value = p; $("#pw").type = $("#pw2").type = "text"; $("#pw").dispatchEvent(new Event("input")); toast("Strong password generated — save it somewhere safe"); };
    }
    document.querySelectorAll("[data-reveal]").forEach(b => b.onclick = () => { const f = document.getElementById(b.dataset.reveal); const show = f.type === "password"; f.type = show ? "text" : "password"; b.innerHTML = ico(show ? "eyeOff" : "eye"); b.setAttribute("aria-label", show ? "Hide password" : "Show password"); });
    $("#back").onclick = () => gate();
    $("#pw").focus();
    const go = async () => {
      const pw = $("#pw").value;
      if (pw.length < 10) return err("Use at least 10 characters for your password.", true);
      if (!exists && pw !== $("#pw2").value) return err("Passwords do not match.", true);
      const btn = $("#go"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> ${exists ? "Unlocking…" : "Encrypting…"}`;
      let r, fresh = null;
      lastLockRequest = "";
      if (exists) r = await window.atlas.openVault(vaultPath, pw);
      else { fresh = normalize({ boards: starter() }); r = await window.atlas.createVault(vaultPath, pw, fresh); }
      if (!$("#pw")) return; // the gate was rebuilt meanwhile
      if (r?.ok && r.needsUpgrade) return upgradeStep(pw, r.needsUpgrade);
      $("#pw").value = ""; if ($("#pw2")) $("#pw2").value = "";
      if (!r?.ok) { btn.disabled = false; btn.textContent = exists ? "Unlock" : "Create encrypted vault"; if (r?.code === "locked") return cancelledByLock(); return err(openError(r), r?.code === "password" || !r?.code); }
      unlocked(r, fresh);
    };
    $("#go").onclick = go;
    $("#step").onkeydown = e => { if (e.key === "Enter" && e.target.tagName === "INPUT") go(); }; // replaced, not added: chooseVault can run again on this step (cancelledByLock)
  }
  // A 1.x vault: the password is verified, nothing was written yet. Upgrade only after the user agrees.
  function upgradeStep(pw, info) {
    $("#step").innerHTML = `<p class="path">${esc(vaultPath)}</p><h2>Upgrade this vault?</h2><p class="hint gate-upgrade">This vault was made by RedactPad 1.x. Upgrade it to open it in 2.0? Afterwards RedactPad 1.x can't open it. A copy of the current file is kept for 30 days in the folder next to it.</p><button class="primary" id="upgrade">Upgrade and open</button><button class="secondary" id="back">Back</button>`;
    $("#upgrade").focus();
    $("#back").onclick = () => { pw = ""; gate(); };
    $("#upgrade").onclick = async () => {
      const btn = $("#upgrade"); btn.disabled = true; $("#back").disabled = true; btn.innerHTML = `<span class="spinner"></span> Upgrading…`;
      const stop = watchProgress(null, p => { if (btn.isConnected && (p.op === "upgrade" || p.op === "adopt")) btn.innerHTML = `<span class="spinner"></span> Upgrading… ${pct(p)}%`; });
      lastLockRequest = "";
      const r = await window.atlas.openVault(vaultPath, pw, { upgrade: true }); stop();
      if (!btn.isConnected) return;
      if (r?.code === "locked") { pw = ""; return cancelledByLock(); }
      if (!r?.ok || r.needsUpgrade) { pw = ""; btn.disabled = false; $("#back").disabled = false; btn.textContent = "Upgrade and open"; return err(openError(r)); }
      pw = ""; unlocked(r, null, info);
    };
  }
  // Main cancelled the unlock because a lock request arrived meanwhile: show the unlock step again for the same vault
  // (a vault being created may already exist now) with the lock's reason and an empty, focused password field.
  async function cancelledByLock() {
    const box = $("#gatebox"), msg = lockedMessage(), file = vaultPath;
    document.body.classList.remove("locking"); // a panic's cover: nothing to hide on the gate, and it would block the focus
    const exists = await window.atlas.vaultExists(file);
    if (!box?.isConnected) return;
    await chooseVault(exists, file);
    if (!box.isConnected) return;
    const e = $("#gateerror"); e.className = "info"; e.textContent = msg;
    // a panic's cover can keep the field hidden for a frame or two: retry while nothing else has the focus
    const focusPw = (n = 0) => { const f = $("#pw"); if (!box.isConnected || !f || document.activeElement !== document.body) return; f.focus(); if (document.activeElement !== f && n < 10) requestAnimationFrame(() => focusPw(n + 1)); };
    focusPw();
  }
  function unlocked(r, fresh, upgradeInfo) {
    data = normalize(fresh || r.data); epoch++; saveFailed = null; saveClosed = false;
    storeName = r.storeName || ""; missingAtts = new Set(Array.isArray(r.missing) ? r.missing : []);
    boardId = data.boards[0].id; view = { type: "board" }; search = ""; lastActive = Date.now(); lastSaved = null;
    const e = epoch, box = $("#gatebox"); box.classList.add("leaving");
    try { localStorage.setItem("rp.hasVault", "1"); } catch { /* ignore */ }
    setTimeout(() => { if (!live(e)) return; applySettings(); renderShell(); afterUnlock(r, !!fresh, upgradeInfo); }, 280);
  }
  $("#gateSite").onclick = () => window.atlas.openSite();
  $("#gateAbout").onclick = () => window.atlas.openSite();
  $("#chooseExisting").onclick = () => chooseVault(true);
  $("#chooseNew").onclick = () => chooseVault(false);
  try { renderPortable($("#portable"), path => chooseVault(true, path)); } catch (e) { console.error(e); } // F18 USB card (import.js)
}
// Runs once the main screen is up after unlocking (or creating) a vault, in this order (spec section 5, "After unlock").
async function afterUnlock(r, created, upgradeInfo) {
  const e = epoch, ok = () => live(e);
  syncLockOptions();
  if (created) toast("Vault created — welcome to RedactPad");
  if (r?.upgraded) {
    const hasAtts = allCards().some(({ c }) => c.attachments.length) || !!upgradeInfo?.attachments;
    if (hasAtts && !S().attachInfoSeen) await showAttachInfo();
    else toast("Vault upgraded to RedactPad 2.0. A copy of the old file is kept for 30 days in the folder next to it.", "info", { ms: 8000 });
    if (!ok()) return;
  }
  if (r?.recovered) {
    const at = r.recovered.at ? new Date(r.recovered.at) : null;
    const when = !at ? "the last good copy" : `the copy saved at ${hhmm(at)}${dayKey(at) === dayKey() ? " today" : " on " + fmtDate(at)}`;
    await new Promise(res => {
      const w = modal(`<h2>Vault recovered</h2><p>The vault file was damaged, probably by a crash or power loss. RedactPad opened ${esc(when)}.</p><div class="dialog-actions"><button class="primary" id="recOk">OK</button></div>`, { dismiss: () => { closeLayer(w); res(); } });
      w.querySelector("#recOk").onclick = () => { closeLayer(w); res(); };
    });
    if (!ok()) return;
  }
  if (r?.adopted) {
    const a = r.adopted, folder = storeName || "a new folder";
    toast(a.failed ? `This vault looks like a copy of another vault. ${a.failed} attachment${a.failed === 1 ? "" : "s"} couldn't be copied to “${folder}”, so ${a.failed === 1 ? "it is" : "they are"} still read from “${a.from || "the other folder"}”.`
      : `This vault looks like a copy of another vault, so its attachments were copied to “${folder}” to keep both independent.`, "info", { ms: 10000 });
  }
  if (missingAtts.size) {
    const n = missingAtts.size;
    showBanner("missing", { kind: "warn", dismissible: true, text: `${n} attachment${n === 1 ? " is missing. It should" : "s are missing. They should"} be in the folder “${storeName || "files"}” next to your vault.` });
  }
  for (const fn of [purgeTrash, recoverDrafts, dueSoonToast]) { if (!ok()) return; try { await fn(); } catch (err) { console.error(err); } }
}
const LOCK_MESSAGES = {
  idle: "Locked after a period of inactivity.", minimize: "Locked because the window was minimized.",
  sleep: "Locked because the computer went to sleep.", screen: MAC ? "Locked because the screen was locked." : "Locked because Windows was locked.",
  panic: "Locked with the panic hotkey.", quit: ""
};
let lastLockRequest = ""; // reason of main's latest app:lock-request (boot.js); cleared when an unlock starts
const lockedMessage = () => LOCK_MESSAGES[lastLockRequest] || "Locked.";
// lock(reason): idle | minimize | sleep | screen | panic | quit | manual (Ctrl+L). A dirty editor becomes a draft (never committed),
// then a quiet save, lockVault, onLock callbacks, close layers, reset, gate. Panic hides everything synchronously first.
let locking = false, lockReason = "";
let restoring = false; // a backup restore is running in main (trash.js trashRunRestore): a lock must not save the old notes over it
async function lock(reason = "manual", { discard = false } = {}) {
  if (reason === "panic") { // before any guard: hide the screen now, tell main once the cover is painted
    document.body.classList.add("locking");
    requestAnimationFrame(() => requestAnimationFrame(() => { window.atlas.lockCovered?.(); if (!data && !locking) document.body.classList.remove("locking"); }));
  }
  if (!data) return;
  if (locking) { if (reason === "panic") lockReason = "panic"; return; } // a minimize lock already running reports the panic
  if (reason === "manual" && !discard && saveFailed) { // the last save failed: locking now would lose changes
    const go = await askToConfirm({ title: "Lock without saving?", text: "Your latest changes couldn't be saved. If you lock now, they're lost.", confirmLabel: "Lock anyway" });
    if (!go || !data || locking) return;
  }
  locking = true; lockReason = reason;
  const e = ++epoch; // stops every continuation that captured the old epoch
  try {
    if (activeEditor?.isDirty() && activeEditor.hasContent()) { try { activeEditor.draft(); } catch (err) { console.error(err); } } // F7: kept as an encrypted draft
    if (!discard && !restoring) await save({ quiet: true }); // during a restore the file on disk is newer than what is on screen
    if (e !== epoch) return; // main wiped the session meanwhile (onLocked)
    saveClosed = true; // nothing saves after lockVault
    await window.atlas.lockVault();
    if (e !== epoch) return;
    endSession();
    gate(LOCK_MESSAGES[lockReason] ?? "", true);
  } finally { locking = false; if (e === epoch || !data) document.body.classList.remove("locking"); }
}
// Main already wiped the session (a lock deadline passed): drop everything without saving.
function lockedByMain() {
  if (!data && !locking) return;
  epoch++; saveClosed = true; endSession(); gate("Locked.", true);
}
function endSession() {
  runLockCallbacks();
  closeAllLayers(); activeEditor = null; editing = null; data = null; vaultPath = ""; search = ""; boardId = ""; view = { type: "board" };
  lastSaved = null; storeName = ""; missingAtts = new Set(); banners.clear(); saveFailed = null; panicWarning = ""; toastReturn = null;
  $("#toasts").innerHTML = "";
  window.atlas.protectWindow(false);
}

/* ---------- global behaviour ---------- */
["pointermove", "pointerdown", "keydown", "wheel"].forEach(ev => addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true, capture: true }));
setInterval(() => {
  const chip = $("#lockchip"); if (!data || !chip) return;
  const min = S().autoLockMin; if (!min) { chip.classList.add("hidden"); return; }
  const left = min * 60000 - (Date.now() - lastActive);
  if (left <= 0) { lock("idle"); return; }
  const show = left <= 30000; chip.classList.toggle("hidden", !show);
  if (show) $("#lockleft").textContent = "Locking in " + Math.ceil(left / 1000) + "s";
}, 1000);
setInterval(() => { if (data) purgeTrash(); }, 3600e3);
document.addEventListener("visibilitychange", () => { if (document.hidden && data && S().lockOnMinimize) lock("minimize"); });
addEventListener("blur", () => { if (data && S().blurOnBlur) document.body.classList.add("away"); });
addEventListener("focus", () => document.body.classList.remove("away"));
document.addEventListener("keydown", e => {
  trapTab(e);
  if (e.key === "F6" && !e.ctrlKey && !e.altKey && !e.metaKey) { if (toggleToastFocus()) e.preventDefault(); return; }
  if (!data) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || !!document.activeElement?.isContentEditable;
  if (e.key === "Escape") {
    if (e.isComposing || e.keyCode === 229) return; // Esc that cancels IME input (e.g. Japanese) belongs to the IME
    const top = layers.at(-1);
    if (top) { e.preventDefault(); top.dismiss(); }
    else if (search && document.activeElement === $("#search")) { search = ""; $("#search").value = ""; renderCards(false); }
    return;
  }
  const top = layers.at(-1);
  if (top?.el?._nav && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { top.el._nav(e.key === "ArrowLeft" ? -1 : 1); return; }
  if (mod && k === "s" && top?.el?.doSave) { e.preventDefault(); top.el.doSave(); return; }
  if (mod && k === "f" && top?.el?.find) { e.preventDefault(); top.el.find(); return; }
  if (e.key === "F3" && top?.el?.findStep) { e.preventDefault(); top.el.findStep(e.shiftKey ? -1 : 1); return; }
  if (mod && k === "l") { e.preventDefault(); lock("manual"); return; }
  if (mod && e.shiftKey && k === "h") { e.preventDefault(); setSetting("privacy", !S().privacy); renderCards(false); return; }
  if (layers.length) return;
  if (mod && k === "k") { e.preventDefault(); openSwitcher(); }
  else if (mod && k === "z" && !e.shiftKey && !typing) { if (undoLastDelete()) e.preventDefault(); }
  else if (mod && k === "n") { e.preventDefault(); openCard(null); }
  else if (mod && k === "f") { e.preventDefault(); $("#search")?.focus(); $("#search")?.select(); }
  else if (mod && k === ",") { e.preventDefault(); showSettings(); }
  else if (e.key === "?" && !typing) { e.preventDefault(); showShortcuts(); }
});
