"use strict";
// Fixture builders for test/vault.test.js (1.x vaults with inline attachments, hand-made share files).
// The 1.x sealing code is copied from RedactPad 1.3.0 (a1319aa:src/main.js): v1 = no kdf field (scrypt N=16384),
// v2 = kdf {N:65536, r:8, p:1}; AES-256-GCM without AAD.
const crypto = require("crypto");

const KDF_V1 = { N: 16384, r: 8, p: 1 };
const KDF_V2 = { N: 65536, r: 8, p: 1 };
const keyFor = (password, salt, k) => crypto.scryptSync(password, salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 });

function seal1x(data, password, from) {
  const kdf = from === 1 ? KDF_V1 : KDF_V2, salt = crypto.randomBytes(16), key = keyFor(password, salt, kdf);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  const box = { salt: salt.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: enc.toString("base64") };
  return JSON.stringify(from === 1 ? box : { v: 2, kdf, ...box });
}

// 1.x data: inline base64 attachments in one card, plus one more in a second card
function oldData(imgs) {
  return { boards: [{ id: "b1", name: "Old board", cards: [
    { id: "c1", title: "Photos", body: "hello", color: "#6652b5", pinned: false, updated: 1, attachments: imgs.map((b, i) => ({ name: `img${i}.png`, size: b.length, mime: i === 0 ? "image/png" : "weird mime", data: b.toString("base64") })) },
    { id: "c2", title: "Other", body: "", updated: 2, attachments: [{ name: "trash.txt", size: 2, mime: "text/plain", data: Buffer.from("hi").toString("base64") }] }
  ] }] };
}

function sealShare(payload, password, kdf = KDF_V2) {
  const salt = crypto.randomBytes(16), key = keyFor(password, salt, KDF_V2), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from("rp:share:v1"));
  const ct = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final()]);
  return JSON.stringify({ v: 1, app: "RedactPad", type: "card", kdf, salt: salt.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: ct.toString("base64") });
}

module.exports = { seal1x, oldData, sealShare };
