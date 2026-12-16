// 回覧板サイト(複数グループ・Webプッシュ通知・既読確認対応) Cloudflare Workers + KV
// 見る画面: /g/グループID  載せる画面: /g/グループID/post  グループ登録: /new
// 階層対応: 小グループは登録時に「大グループID」を指定。大グループの投稿は、配下の小グループの画面に自動で出て、通知も一斉に届く
// 必要な環境変数(Secrets): ADMIN_PASS, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY

const MAX = 10 * 1024 * 1024, KEEP = 100;
const TYPES = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png", doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const LABEL = { pdf: "PDF", jpg: "写真", png: "写真", doc: "Word", docx: "Word" };
const SLUG = "[a-z0-9-]{2,30}";
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// 画面に付ける、ブラウザへの指示: 他のサイトに埋め込まない / 種類を勝手に推測しない / 外のサイトへ元のURLを渡さない
const SECURE = { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff" } });
const sha = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, "0")).join("");
const jst = () => new Date(Date.now() + 9 * 36e5);
const today = () => { const d = jst(); return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`; };
const nowStr = () => { const d = jst(); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };

const CSS = `:root{--bg:#F6F3EC;--ink:#1E1E1E;--s:#4A4A4A;--card:#fff;--g:#1F6F4A;--line:#C9C2B2;--err:#B3261E;--sub:#EBF3EF}
@media(prefers-color-scheme:dark){:root{--bg:#1B1D1B;--ink:#F2F2F2;--s:#CFCFCF;--card:#262926;--g:#3FA877;--line:#4B504B;--err:#FF8A80;--sub:#1E3329}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:22px/1.7 "BIZ UDPGothic","Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif}
main{max-width:640px;margin:0 auto;padding:24px 16px 60px}h1{font-size:32px;margin:0 0 16px}
.c{background:var(--card);border:2px solid var(--line);border-radius:16px;padding:16px;margin-bottom:16px}
.c.notice{background:var(--sub);border-color:var(--g)}
.t{font-weight:bold;word-break:break-all}.d{color:var(--s);font-size:18px}img{max-width:100%;border-radius:10px;margin-top:8px}
a.b,button,input{font:inherit}a.b,button{display:block;width:100%;text-align:center;text-decoration:none;font-weight:bold;font-size:24px;padding:16px;border-radius:14px;border:0;background:var(--g);color:#fff;cursor:pointer;margin-top:10px}
button.outline{background:none;border:3px solid var(--g);color:var(--g)}
button.done{background:var(--sub);border:2px solid var(--g);color:var(--g);font-size:20px;padding:12px}
button.r{background:none;border:2px solid var(--err);color:var(--err);font-size:18px;padding:8px}
button.sm{font-size:18px;padding:8px 12px;width:auto;display:inline-block;margin-top:6px}
button:disabled{opacity:.5}
input{width:100%;padding:12px;border:2px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);margin:6px 0 14px}
#m{font-weight:bold;margin-top:12px;word-break:break-all}
.readers{margin-top:12px;padding-top:10px;border-top:1px dashed var(--line);font-size:18px;color:var(--s)}
.badge{display:inline-block;background:var(--g);color:#fff;font-size:16px;padding:2px 10px;border-radius:99px;margin-right:6px}
.unread{background:#FBE9E9;border:2px solid #E9B4B4;border-radius:16px;padding:12px;margin-bottom:16px;color:#1E1E1E}
.unread .hd{display:flex;align-items:center;justify-content:space-between;font-weight:bold;font-size:24px;margin:2px 4px 10px}
.cnt{background:#E5352B;color:#fff;border-radius:99px;padding:2px 18px;font-size:22px}
.rows{background:var(--card);border-radius:12px;overflow:hidden;margin-bottom:16px}
.unread .rows{margin-bottom:0}
.row{display:flex;align-items:center;gap:12px;padding:14px;border-top:1px solid var(--line);text-decoration:none;color:var(--ink)}
.row:first-child{border-top:0}
.row .ic{flex:none;width:44px;height:44px;display:flex;align-items:center;justify-content:center}
.row .tx{flex:1;min-width:0}.row .tt{font-weight:bold;word-break:break-all;line-height:1.4}.row .dd{color:var(--s);font-size:18px}
.row .ch{flex:none;color:var(--s);font-size:30px}
.ok{flex:none;background:var(--sub);color:var(--g);border:1px solid var(--g);border-radius:99px;padding:4px 12px;font-size:17px;font-weight:bold}
.bar{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}.bar .tl{font-weight:bold;font-size:26px}
button.back{display:block;width:auto;background:none;color:var(--g);font-size:22px;padding:8px 4px;margin:0}
@media(prefers-color-scheme:dark){.unread{background:#3A2323;border-color:#6B3B3B;color:#F2F2F2}}`;

const page = (title, body, script = "", headExtra = "") => new Response(`<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png">${headExtra}<title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main>${script ? `<script>${script}</script>` : ""}</body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8", ...SECURE } });
const notFound = () => page("見つかりません", `<h1>見つかりません</h1><div class="c">アドレスが違うようです。</div>`);

function detect(b) {
  const s = (...a) => a.every((v, i) => b[i] === v);
  return s(0x25, 0x50, 0x44, 0x46) ? "pdf" : s(0xff, 0xd8, 0xff) ? "jpg" : s(0x89, 0x50, 0x4e, 0x47) ? "png"
    : s(0xd0, 0xcf, 0x11, 0xe0) ? "doc" : s(0x50, 0x4b, 0x03, 0x04) ? "docx" : null;
}
const hmac = async (k, m) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(k), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(m)))].map(b => b.toString(16).padStart(2, "0")).join("");
};

// ---- Web Push 暗号化・送信処理 (RFC 8291 / Web Crypto API) ----
const b64uToBuf = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
const bufToB64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const concat = (...a) => { const r = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of a) { r.set(x, o); o += x.length; } return r; };

async function sendWebPush(sub, payload, env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw new Error("VAPID鍵が設定されていません");
  const pubBytes = b64uToBuf(env.VAPID_PUBLIC_KEY);
  const jwk = { kty: "EC", crv: "P-256", x: bufToB64u(pubBytes.slice(1, 33)), y: bufToB64u(pubBytes.slice(33, 65)), d: env.VAPID_PRIVATE_KEY };
  const vapidKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

  const aud = new URL(sub.endpoint).origin;
  const enc = new TextEncoder();
  const jwtHeader = bufToB64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const jwtClaim = bufToB64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 43200, sub: "mailto:admin@example.com" })));
  const jwtSig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapidKey, enc.encode(`${jwtHeader}.${jwtClaim}`));
  const jwt = `${jwtHeader}.${jwtClaim}.${bufToB64u(jwtSig)}`;

  const clientPub = await crypto.subtle.importKey("raw", b64uToBuf(sub.keys.p256dh), { name: "ECDH", namedCurve: "P-256" }, true, []);
  const serverKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const sharedSecret = await crypto.subtle.deriveBits({ name: "ECDH", public: clientPub }, serverKeys.privateKey, 256);
  const serverPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey));
  const authSecret = b64uToBuf(sub.keys.auth);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const hkdf = async (ikm, s, info, len) => {
    const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, k, len * 8));
  };
  const prk = await hkdf(sharedSecret, authSecret, concat(enc.encode("WebPush: info\0"), b64uToBuf(sub.keys.p256dh), serverPubRaw), 32);
  const cek = await hkdf(prk, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(prk, salt, enc.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, concat(enc.encode(payload), new Uint8Array([2]))));
  const header = new Uint8Array(21 + serverPubRaw.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = serverPubRaw.length;
  header.set(serverPubRaw, 21);

  const res = await fetch(sub.endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      "TTL": "86400",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "Authorization": `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`
    },
    body: concat(header, ciphertext)
  });
  return res.status !== 404 && res.status !== 410;
}

// ---- Service Worker & Manifest ----
const swScript = () => new Response(`
self.addEventListener("push", e => {
  const d = e.data ? e.data.json() : { title: "新しい回覧板", body: "回覧板が届きました", url: "/" };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: "/icon.png", data: { url: d.url } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const u = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if (new URL(c.url).pathname === u && "focus" in c) return c.focus(); }
    return clients.openWindow(u);
  }));
});`, { headers: { "content-type": "application/javascript; charset=utf-8", "service-worker-allowed": "/" } });

async function manifest(slug, env) {
  const g = await env.FILES.get("g:" + slug, "json");
  if (!g) return notFound();
  return json({
    name: g.name + "の回覧板",
    short_name: g.name,
    start_url: "/g/" + slug,
    scope: "/g/" + slug,
    display: "standalone",
    background_color: "#F6F3EC",
    theme_color: "#1F6F4A",
    icons: [{ src: "/icon.png", sizes: "192x192", type: "image/png" }]
  });
}

// ログイン中か確認(クッキー)
async function session(req, env, slug) {
  const t = (/(?:^|; )s=([^;]+)/.exec(req.headers.get("cookie") || "") || [])[1];
  const [sl, exp, sig] = (t || "").split(".");
  if (!sig || sl !== slug || !(+exp > Date.now()) || !env.ADMIN_PASS) return null;
  const g = await env.FILES.get("g:" + slug, "json");
  return g && sig === await hmac(env.ADMIN_PASS + g.h, sl + "." + exp) ? g : null;
}
const needLogin = () => json({ ok: false, message: "ログインし直してください。" }, 401);

// ---- 見る画面(住民用：通知登録＋「見ました」機能つき) ----
// ---- 通知の分割送信 ----
// 投稿すると、送り先を PUSH_CHUNK 件ずつに分けて Queue に積む。Queue 側(queue 関数)が、順番に送る。
// 数万人に一斉送信しても、1回の処理の上限(外部通信の回数・時間)に当たらない。Queue をつないでいないときは、その場で順番に送る。
// 大グループの投稿で、同じスマホが「大グループ」と「小グループ」の両方に登録していても、1回だけ送る。
const PUSH_CHUNK = 200;
// 通知の送り先は、ブラウザ各社の「決まった配信サービス」だけ許可する(それ以外は、このサーバーから通信しない)
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)web\.push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
const okEndpoint = e => { try { const u = new URL(e); return u.protocol === "https:" && !u.username && !u.password && String(e).length < 600 && PUSH_HOSTS.some(r => r.test(u.hostname)); } catch (x) { return false; } };
const okKey = (v, a, b) => typeof v === "string" && v.length >= a && v.length <= b && /^[A-Za-z0-9_\-+\/=]+$/.test(v);
const SUB_CAP_SMALL = 3000, SUB_CAP_BIG = 10000; // 1グループの通知登録の上限
const SUB_RATE = 300;                            // 同じ接続元からの新規登録: 1時間あたりの上限(公民館のWi-Fiなどで、まとめて登録しても足りる数)
async function rateOk(env, key, limit) {
  const d = await db(env), win = Math.floor(Date.now() / 36e5);
  const r = await d.prepare("INSERT INTO rate (k, n, win) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN win = excluded.win THEN n + 1 ELSE 1 END, win = excluded.win RETURNING n").bind(key, win).all();
  if (Math.random() < 0.02) await d.prepare("DELETE FROM rate WHERE win < ?").bind(win - 2).run();
  return r.results[0].n <= limit;
}
async function enqueuePush(env, ctx, { slug, kids, title, body }) {
  const d = await db(env);
  const targets = [slug, ...kids.map(k => k.s)].slice(0, 90);
  const ex = kids.map(k => k.s).slice(0, 80);
  // 送り先を endpoint 順に並べて、PUSH_CHUNK 件おきの区切りを取る
  const r = await d.prepare("SELECT slug, endpoint FROM (SELECT slug, endpoint, ROW_NUMBER() OVER (PARTITION BY slug ORDER BY endpoint) AS rn FROM push_subs WHERE slug IN (" + targets.map(() => "?").join(",") + ")) WHERE (rn - 1) % ? = 0 ORDER BY slug, endpoint")
    .bind(...targets, PUSH_CHUNK).all();
  const by = {};
  for (const x of r.results) (by[x.slug] = by[x.slug] || []).push(x.endpoint);
  const msgs = [];
  for (const s of Object.keys(by)) by[s].forEach((lo, i) => msgs.push({ s, lo, hi: by[s][i + 1] === undefined ? null : by[s][i + 1], ex: s === slug ? ex : [], t: title, b: body, u: "/g/" + s }));
  if (!msgs.length) return;
  if (env.PUSH_QUEUE) { for (const part of chunk(msgs, 50)) await env.PUSH_QUEUE.sendBatch(part.map(m => ({ body: m }))); return; }
  const run = async () => { for (const m of msgs) await pushChunk(env, m).catch(e => console.error(e)); };
  if (ctx && ctx.waitUntil) ctx.waitUntil(run()); else await run();
}
async function pushChunk(env, m) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw new Error("VAPID鍵が設定されていません");
  const d = await db(env);
  const ex = (m.ex || []).slice(0, 80);
  const sql = "SELECT endpoint, p256dh, auth FROM push_subs WHERE slug = ? AND endpoint >= ?" + (m.hi !== null ? " AND endpoint < ?" : "")
    + (ex.length ? " AND NOT EXISTS (SELECT 1 FROM push_subs k WHERE k.endpoint = push_subs.endpoint AND k.slug IN (" + ex.map(() => "?").join(",") + "))" : "");
  const rows = (await d.prepare(sql).bind(m.s, m.lo, ...(m.hi !== null ? [m.hi] : []), ...ex).all()).results;
  const payload = JSON.stringify({ title: m.t, body: m.b, url: m.u });
  const dead = rows.filter(x => !okEndpoint(x.endpoint)).map(x => x.endpoint);
  for (const part of chunk(rows.filter(x => okEndpoint(x.endpoint)), 10)) {
    const res = await Promise.all(part.map(x => sendWebPush({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }, payload, env).catch(() => true)));
    part.forEach((x, i) => { if (!res[i]) dead.push(x.endpoint); });
  }
  // 配信先が「もう無い」(404/410)と返した購読だけを消す
  for (const part of chunk(dead, 50)) await d.prepare("DELETE FROM push_subs WHERE slug = ? AND endpoint IN (" + part.map(() => "?").join(",") + ")").bind(m.s, ...part).run();
}

// ---- 階層(大グループ→小グループ) ----
// 小グループの g レコードに p(大グループのID)が入る。大グループの投稿は、小グループの画面で「閲覧時に」合成する(後から加入した小グループにも見える)
// ---- 「見ました」の記録(D1: 1人1行) ----
// reads(owner=投稿したグループ, post=回覧板ID, viewer=見た人のグループ, uid=端末ID)。同じ回覧板に何百人が同時に押しても、記録が消えない
// 最初に使うときに、表は自動で作る(env.DB に D1 をつなぐだけでよい)
let DB_READY = false;
async function db(env) {
  if (!env.DB) throw new Error("D1(DB)が設定されていません");
  if (!DB_READY) {
    await env.DB.batch([
      env.DB.prepare("CREATE TABLE IF NOT EXISTS reads (owner TEXT NOT NULL, post TEXT NOT NULL, viewer TEXT NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, at TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (owner, post, viewer, uid))"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS reads_by_uid ON reads (viewer, uid)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS push_subs (slug TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (slug, endpoint))"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS push_by_endpoint ON push_subs (endpoint)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, win INTEGER NOT NULL)")
    ]);
    DB_READY = true;
  }
  return env.DB;
}
const NAMES_N = 20; // 名前まで出すのは新しい回覧板の NAMES_N 件まで(人数は全件)
const chunk = (a, n) => { const r = []; for (let i = 0; i < a.length; i += n) r.push(a.slice(i, i + n)); return r; };
// 確認状況: out[回覧板ID][グループ] = { n: 人数, rs: [{name, at}] (名前を出さない回覧板は null) }
async function readSummary(env, owner, ids, viewers, onlyViewer) {
  const out = {};
  for (const id of ids) { out[id] = {}; for (const v of viewers) out[id][v] = { n: 0, rs: null }; }
  if (!ids.length) return out;
  const d = await db(env);
  const vf = onlyViewer ? " AND viewer = ?" : "";
  const base = onlyViewer ? [owner, onlyViewer] : [owner];
  for (const part of chunk(ids, 80)) {
    const r = await d.prepare("SELECT post, viewer, COUNT(*) AS n FROM reads WHERE owner = ?" + vf + " AND post IN (" + part.map(() => "?").join(",") + ") GROUP BY post, viewer").bind(...base, ...part).all();
    for (const x of r.results) if (out[x.post] && out[x.post][x.viewer]) out[x.post][x.viewer].n = x.n;
  }
  const top = ids.slice(0, NAMES_N);
  for (const id of top) for (const v of viewers) out[id][v].rs = [];
  const r = await d.prepare("SELECT post, viewer, name, at FROM reads WHERE owner = ?" + vf + " AND post IN (" + top.map(() => "?").join(",") + ") ORDER BY ts").bind(...base, ...top).all();
  for (const x of r.results) if (out[x.post] && out[x.post][x.viewer] && out[x.post][x.viewer].rs) out[x.post][x.viewer].rs.push({ name: x.name, at: x.at });
  return out;
}
async function dropReads(env, owner, ids) {
  if (!env.DB || !ids.length) return;
  const d = await db(env);
  await d.batch(ids.map(id => d.prepare("DELETE FROM reads WHERE owner = ? AND post = ?").bind(owner, id)));
}
const PARENT_SHOW = 50, DETAIL = 30;
async function feed(slug, g, env) {
  const own = (await env.FILES.get("i:" + slug, "json") || []).map(x => ({ ...x, o: slug }));
  if (!g.p) return own;
  const pg = await env.FILES.get("g:" + g.p, "json");
  if (!pg) return own;
  const par = (await env.FILES.get("i:" + g.p, "json") || []).slice(0, PARENT_SHOW).map(x => ({ ...x, o: g.p, on: pg.name }));
  return [...own, ...par].sort((a, b) => (b.ts || 0) - (a.ts || 0));
}
const FN = /^[0-9a-f]{32}\.(pdf|jpg|png|doc|docx)$/;
const filesOf = x => x.a || (x.n.endsWith(".txt") ? [] : [x.n]);
const ICON = {
  mega: '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><path d="M6 19h8l17-9v28l-17-9H6z" fill="#F29E38"/><rect x="9" y="29" width="6" height="11" rx="2" fill="#F29E38"/><path d="M37 18q5 6 0 12" stroke="#F29E38" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
  shield: '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><path d="M24 4l15 5v13c0 10-7 17-15 21C16 39 9 32 9 22V9z" fill="#2F66D0"/><path d="M17 24l5 5 9-10" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  recycle: '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><g stroke="#3F73D9" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M9 24a15 15 0 0 1 26-10"/><path d="M37 5v10H27"/><path d="M39 24a15 15 0 0 1-26 10"/><path d="M11 43V33h10"/></g></svg>'
};
const rowIcon = t => /防犯|パトロール|防災|見守り|安全/.test(t) ? ICON.shield : /ごみ|ゴミ|資源|回収/.test(t) ? ICON.recycle : ICON.mega;
const bodyHtml = x => x.b ? `<div style="margin:10px 0;word-break:break-word">${esc(x.b).replace(/\n/g, "<br>")}</div>` : "";
async function view(slug, env) {
  const g = await env.FILES.get("g:" + slug, "json");
  if (!g) return notFound();
  const idx = await feed(slug, g, env);
  const kids = (await groupList(env)).filter(x => x.p === slug);
  // 詳細カード(一覧の行を押すと開く)と、一覧の行(未確認/過去に振り分ける)
  const cards = idx.map(x => `<div class="c post" data-id="${x.n}" style="display:none"><div class="d">${x.on ? `<span class="badge">${esc(x.on)}より</span>` : ""}${esc(x.d)}</div><div class="t">${esc(x.t)}</div>`
    + bodyHtml(x)
    + filesOf(x).map((f, i, a) => (/jpg|png/.test(f) ? `<a href="/f/${f}"><img loading="lazy" src="/f/${f}" alt="${esc(x.t)}"></a>` : "")
      + `<a class="b" href="/f/${f}">${a.length > 1 ? (i + 1) + "つ目の" : ""}${LABEL[f.split(".")[1]]}を開く</a>`).join("")
    + `<button type="button" class="outline read-btn" data-id="${x.n}">見ました（確認）</button></div>`).join("");
  const rows = idx.map(x => `<a class="row" data-id="${x.n}" href="#p=${x.n}"><span class="ic">${rowIcon(x.t)}</span><span class="ok" style="display:none">✓ 確認済み</span><div class="tx"><div class="tt">${esc(x.t)}</div><div class="dd">${x.on ? esc(x.on) + "より　" : ""}${esc(x.d)}</div></div><span class="ch">›</span></a>`).join("");
  const homeList = `<div class="unread" id="unreadBox" style="display:none"><div class="hd"><span>未確認のお知らせ</span><span class="cnt" id="cnt"></span></div><div class="rows" id="unreadList"></div></div>
  <div class="c notice" id="allDone" style="display:none"><div class="t" id="allDoneTx"></div></div>
  <button type="button" class="outline" id="pastBtn" style="display:none">過去の回覧板を見る</button>`;

  const kidsBox = kids.length ? `<div class="c"><div class="t">この大グループの小グループ</div>${kids.map(k => `<a class="b" href="/g/${k.s}">${esc(k.n)}</a>`).join("")}</div>` : "";
  const topBox = `
  <div class="c" id="pushBox" style="display:none">
    <div class="t">新しい回覧板のお知らせ（通知）</div>
    <div id="pushDesc" class="d">回覧が載ったときにスマホへ通知します。</div>
    <button type="button" id="pushBtn">通知を受け取る</button>
  </div>
  <div class="c notice" id="nameBox">
    <div id="nameEdit">
      <div class="t">はじめに「お名前」を入れてください</div>
      <div class="d">回覧板の「見ました」ボタンを押すときに使います。</div>
      <input id="uname" maxlength="20" placeholder="例: 佐藤 一郎">
      <button type="button" id="saveName">名前を保存する</button>
    </div>
    <div id="nameShow" style="display:none">
      <div>お名前：<strong id="dispName"></strong> <button type="button" class="outline sm" id="editNameBtn">変更</button></div>
    </div>
  </div>`;

  const script = String.raw`
const $=i=>document.getElementById(i), S="${slug}", VKEY="${esc(env.VAPID_PUBLIC_KEY || "")}";
let uid = localStorage.getItem("kb_uid");
if (!uid) { uid = crypto.randomUUID(); localStorage.setItem("kb_uid", uid); }

function renderName() {
  const n = localStorage.getItem("kb_name") || "";
  if (n) { $("nameEdit").style.display="none"; $("nameShow").style.display="block"; $("dispName").textContent=n; $("uname").value=n; }
  else { $("nameEdit").style.display="block"; $("nameShow").style.display="none"; }
}
$("saveName").onclick = () => {
  const v = $("uname").value.trim();
  if (!v) return alert("お名前を入力してください。");
  localStorage.setItem("kb_name", v); renderName();
};
$("editNameBtn").onclick = () => { $("nameEdit").style.display="block"; $("nameShow").style.display="none"; };
renderName();

// 未確認 / 過去の回覧板の一覧と、画面の切り替え(ホーム → 過去の回覧板 / 詳細)
const ROWS = [...document.querySelectorAll(".row")];
let MINE = {}, listHash = "";
function renderLists() {
  const un = $("unreadList"), pa = $("pastList");
  un.innerHTML = ""; pa.innerHTML = "";
  let n = 0;
  ROWS.forEach(row => {
    const done = !!MINE[row.dataset.id];
    row.querySelector(".ok").style.display = done ? "" : "none";
    row.querySelector(".ic").style.display = done ? "none" : "";
    (done ? pa : un).append(row);
    if (!done) n++;
  });
  const past = ROWS.length - n;
  $("cnt").textContent = n + "件";
  $("unreadBox").style.display = n ? "block" : "none";
  $("allDone").style.display = n ? "none" : "block";
  $("allDoneTx").textContent = ROWS.length ? "未確認のお知らせはありません。" : "まだ回覧はありません。";
  $("pastBtn").style.display = past ? "block" : "none";
  $("pastEmpty").style.display = past ? "none" : "block";
}
function route() {
  const h = location.hash;
  $("home").style.display = "none"; $("pastScr").style.display = "none"; $("detScr").style.display = "none";
  document.querySelectorAll(".post").forEach(p => p.style.display = "none");
  if (h.indexOf("#p=") === 0) {
    const id = decodeURIComponent(h.slice(3));
    const card = [...document.querySelectorAll(".post")].find(p => p.dataset.id === id);
    if (card) { card.style.display = "block"; $("detScr").style.display = "block"; window.scrollTo(0, 0); return; }
  }
  if (h === "#past") { listHash = "#past"; $("pastScr").style.display = "block"; window.scrollTo(0, 0); return; }
  listHash = ""; $("home").style.display = "block";
}
$("pastBtn").onclick = () => { location.hash = "past"; };
$("pastBack").onclick = () => { location.hash = ""; };
$("detBack").onclick = () => { location.hash = listHash; };
window.addEventListener("hashchange", route);
route();

// 既読状況の読み込みと「見ました」ボタン
async function loadReads() {
  const r = await fetch("/api/reads/" + S + "?uid=" + encodeURIComponent(uid)).then(x => x.json()).catch(() => ({}));
  if (!r.ok) { renderLists(); return; }
  MINE = r.mine;
  renderLists();
  document.querySelectorAll(".read-btn").forEach(b => {
    const info = r.mine[b.dataset.id];
    if (info) {
      b.className = "done read-btn";
      b.textContent = "✓ 確認済み（" + info.name + " / " + info.at + "）";
    }
  });
}
document.querySelectorAll(".read-btn").forEach(b => b.onclick = async () => {
  let name = localStorage.getItem("kb_name") || "";
  if (!name) {
    name = prompt("「見ました」を記録するため、お名前を入力してください（例：佐藤 一郎）");
    if (!name || !name.trim()) return;
    name = name.trim().slice(0, 20);
    localStorage.setItem("kb_name", name);
    renderName();
  }
  b.disabled = true;
  const r = await fetch("/api/read/" + S, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: b.dataset.id, uid, name })
  }).then(x => x.json()).catch(() => ({}));
  b.disabled = false;
  if (r.ok) {
    b.className = "done read-btn";
    b.textContent = "✓ 確認済み（" + r.name + " / " + r.at + "）";
    MINE[b.dataset.id] = { name: r.name, at: r.at };
    renderLists();
  } else alert(r.message || "記録できませんでした。");
});
loadReads();

// 「ホーム画面に追加」の案内(開いたときに自動で表示。追加すると出なくなる)
(() => {
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (standalone) return;
  try { if (localStorage.getItem("a2hsHide") === "1") return; } catch (e) {}
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const box = document.createElement("div");
  box.className = "c notice";
  box.style.display = "none";
  box.innerHTML = '<div class="t">ホーム画面に追加すると、すぐ開けます</div><div id="a2d" class="d" style="margin-top:6px"></div><button id="a2b" type="button" style="display:none">ホーム画面に追加する</button><button id="a2x" type="button" class="outline">もう表示しない</button>';
  document.querySelector("h1").insertAdjacentElement("afterend", box);
  const hide = () => { box.style.display = "none"; try { localStorage.setItem("a2hsHide", "1"); } catch (e) {} };
  $("a2x").onclick = hide;
  let ev = null;
  if (isIOS) {
    $("a2d").innerHTML = "画面下の<strong>「共有ボタン（□に↑）」</strong>を押して、<strong>「ホーム画面に追加」</strong>を選んでください。";
    box.style.display = "block";
  } else {
    $("a2d").textContent = "ボタンを押すだけで、スマホの画面にアイコンができます。";
    window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); ev = e; box.style.display = "block"; $("a2b").style.display = "block"; });
    $("a2b").onclick = async () => {
      if (!ev) return;
      ev.prompt();
      const c = await ev.userChoice.catch(() => ({}));
      ev = null;
      if (c.outcome === "accepted") hide(); else box.style.display = "none";
    };
    window.addEventListener("appinstalled", hide);
  }
})();

// Webプッシュ通知の案内と登録
(async () => {
  if (!VKEY) return;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  $("pushBox").style.display = "block";

  if (isIOS && !isStandalone) {
    $("pushDesc").innerHTML = "iPhoneで通知を受け取るには、画面下の<strong>「共有ボタン（□に↑）」</strong>を押して<strong>「ホーム画面に追加」</strong>をしてから開いてください。";
    $("pushBtn").style.display = "none";
    return;
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    $("pushBox").style.display = "none";
    return;
  }
  const reg = await navigator.serviceWorker.register("/sw.js");
  const cur = await reg.pushManager.getSubscription();
  if (cur && Notification.permission === "granted") {
    $("pushDesc").textContent = "このスマホに新しい回覧板の通知が届きます。";
    $("pushBtn").className = "done";
    $("pushBtn").textContent = "✓ 通知はオンになっています";
    try {
      const k = "subSync:" + S, t = Number(localStorage.getItem(k)) || 0;
      if (Date.now() - t > 604800000) fetch("/api/sub/" + S, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cur) })
        .then(r => { if (r.ok) localStorage.setItem(k, String(Date.now())); }).catch(() => {});
    } catch (e) {}
  }
  $("pushBtn").onclick = async () => {
    $("pushBtn").disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { alert("通知が許可されませんでした。ブラウザの設定を確認してください。"); return; }
      const pad = "=".repeat((4 - VKEY.length % 4) % 4);
      const raw = atob((VKEY + pad).replace(/-/g, "+").replace(/_/g, "/"));
      const key = Uint8Array.from(raw, c => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const r = await fetch("/api/sub/" + S, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub) });
      if (r.ok) {
        $("pushDesc").textContent = "設定完了！新しい回覧板が載るとお知らせが届きます。";
        $("pushBtn").className = "done";
        $("pushBtn").textContent = "✓ 通知はオンになっています";
      }
    } catch (e) { alert("通知の設定に失敗しました。"); }
    finally { $("pushBtn").disabled = false; }
  };
})();`;

  return page(g.name + "の回覧板", `<div id="home"><h1>${esc(g.name)}の回覧板</h1>${topBox}${kidsBox}${homeList}</div>
<div id="pastScr" style="display:none"><div class="bar"><button type="button" class="back" id="pastBack">‹ 戻る</button><div class="tl">過去の回覧板</div><span style="width:72px"></span></div><div class="rows" id="pastList"></div><div class="c" id="pastEmpty" style="display:none">過去の回覧板はまだありません。</div></div>
<div id="detScr" style="display:none"><div class="bar"><button type="button" class="back" id="detBack">‹ 戻る</button><div class="tl">回覧板</div><span style="width:72px"></span></div>${cards}</div>
<div id="rowPool" style="display:none">${rows}</div>`, script, `<link rel="manifest" href="/g/${slug}/manifest.json">`);
}

// ---- 載せる画面(役員用：誰が見たか一覧つき) ----
async function postPage(slug, env, ok, req) {
  const g = await session(req, env, slug);
  if (!g) return Response.redirect(new URL(req.url).origin + "/login?g=" + slug, 302);
  const gl = await groupList(env);
  const kids = gl.filter(x => x.p === slug);
  const gname = Object.fromEntries(gl.map(x => [x.s, x.n]));
  gname[slug] = g.name;
  const idx = await env.FILES.get("i:" + slug, "json") || [];
  const order = [slug, ...kids.map(k => k.s)];
  const subIn = order.slice(0, 90);
  const subCount = (await (await db(env)).prepare("SELECT COUNT(DISTINCT endpoint) AS n FROM push_subs WHERE slug IN (" + subIn.map(() => "?").join(",") + ")").bind(...subIn).all()).results[0].n;
  // 大グループは小グループ分が多いので、内訳つきの集計は新しい DETAIL 件まで
  const detailIds = idx.slice(0, kids.length ? DETAIL : idx.length).map(x => x.n);
  const sum = await readSummary(env, slug, detailIds, order);
  const fmtR = r => `${esc(r.name)}<span style="font-size:15px">(${esc(r.at)})</span>`;
  const readers = id => {
    if (!sum[id]) return `<div class="d">古い回覧のため、小グループごとの集計は省略しています。</div>`;
    const cells = order.map(s => sum[id][s]);
    const total = cells.reduce((n, c) => n + c.n, 0);
    const head = `<span class="badge">確認済み ${total}人</span>`;
    const names = c => c.rs && c.rs.length ? c.rs.map(fmtR).join("、") : "";
    if (order.length === 1) {
      const c = cells[0];
      return head + `<div style="margin-top:6px">${!c.n ? "まだ確認した人はいません" : c.rs ? names(c) : `<span class="d">名前の表示は新しい${NAMES_N}件までです。</span>`}</div>`;
    }
    return head + order.map((s, i) => { const c = cells[i]; return `<div style="margin-top:6px"><strong>${esc(gname[s] || s)}</strong>(${c.n}人)${names(c) ? ": " + names(c) : ""}</div>`; }).join("");
  };
  const list = idx.map((x, i) => `<div class="c"><div class="d">${esc(x.d)}</div><div class="t">${esc(x.t)}</div>
      ${bodyHtml(x)}<div class="readers">${readers(x.n)}</div>
      <button class="r" data-id="${x.n}">この回覧板を削除</button></div>`).join("");

  // 小グループの役員用: 大グループからの回覧と、自分のグループの確認状況
  const bigs = (kids.length || g.k === "big") ? [] : gl.filter(x => !x.p && x.k !== "small" && x.s !== slug);
  const parentBox = (kids.length || g.k === "big") ? "" : `<div class="c"><div class="t">所属する大グループ</div>
<div class="d" style="margin-bottom:6px">選ぶと、大グループの回覧がこのグループの画面にも出ます。あとから変えられます。</div>
<select id="par" style="width:100%;font:inherit;padding:12px;border:2px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);margin:6px 0 10px">
<option value="">選ばない</option>${bigs.map(x => `<option value="${esc(x.s)}"${x.s === g.p ? " selected" : ""}>${esc(x.n)}（${esc(x.s)}）</option>`).join("")}</select>
<button id="parBtn" type="button" class="outline">この内容で保存</button><div id="pm" style="font-weight:bold;margin-top:8px"></div></div>`;
  let inherited = "";
  if (g.p) {
    const pg = await env.FILES.get("g:" + g.p, "json");
    const pidx = pg ? (await env.FILES.get("i:" + g.p, "json") || []).slice(0, DETAIL) : [];
    const psum = await readSummary(env, g.p, pidx.map(x => x.n), [slug], slug);
    const fmt1 = r => `${esc(r.name)}<span style="font-size:15px">(${esc(r.at)})</span>`;
    if (pidx.length) inherited = `<h1 style="font-size:26px;margin-top:32px">大グループ(${esc(pg.name)})からの回覧・確認状況</h1>` + pidx.map(x => {
      const c = psum[x.n][slug], rs = c.rs || [];
      return `<div class="c"><div class="d"><span class="badge">${esc(pg.name)}より</span>${esc(x.d)}</div><div class="t">${esc(x.t)}</div>${bodyHtml(x)}<div class="readers"><span class="badge">確認済み ${c.n}人</span><div style="margin-top:6px">${!c.n ? "まだ確認した人はいません" : rs.length ? rs.map(fmt1).join("、") : `<span class="d">名前の表示は新しい${NAMES_N}件までです。</span>`}</div></div></div>`;
    }).join("");
  }

  const body = `<h1>${esc(g.name)}<br>回覧を載せる</h1><div class="c">
<div class="d" style="margin-bottom:8px">通知登録中のスマホ：<strong>${subCount}台</strong>${kids.length ? `（小グループ${kids.length}件の分を含む）` : ""}</div>${kids.length ? `<div class="d" style="margin-bottom:8px">この大グループに載せた回覧は、配下の小グループの全員に届きます。</div>` : ""}
<label>文章(書かなくても大丈夫です)</label><textarea id="text" maxlength="2000" rows="5" placeholder="ここに文章を書けます" style="width:100%;font:inherit;padding:12px;border:2px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);margin:6px 0 14px"></textarea>
<button id="pick" type="button" class="outline">ファイル・写真をつける(なくても大丈夫です)</button>
<input id="file" type="file" multiple hidden accept="image/*,application/pdf,.pdf,.doc,.docx">
<div id="fn" class="t">まだ選んでいません</div>
<label>題名(書かなくても大丈夫です)</label><input id="title" maxlength="100">
<button id="send" type="button">載せて通知を送る</button><div id="m" style="color:var(--g)">${ok ? "載せて、登録者に通知を送りました。" : ""}</div></div>
${parentBox}<button class="r" id="out" type="button" style="margin-bottom:24px">ログアウト</button><h1 style="font-size:26px">載せたもの・確認状況</h1>${list || `<div class="c">まだありません。</div>`}${inherited}
<div class="c" style="margin-top:32px"><div class="t">QRコードとリンク</div>
<div class="d" style="margin-bottom:6px">ボタンを押すと、ボタンの下にQRコードとリンクが出ます。(ほかの画面には移りません)</div>
<button id="qv" type="button" class="outline">見る側のQRコードとリンク</button><div id="qvb"></div>
<button id="qp" type="button" class="outline">載せる側のQRコードとリンク</button><div id="qpb"></div></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>`;

  return page("回覧板を載せる", body, String.raw`
const $=i=>document.getElementById(i),S="${slug}";
const msg=(t,ok)=>{$("m").textContent=t;$("m").style.color=ok?"var(--g)":"var(--err)"};
$("pick").onclick=()=>$("file").click();
if($("parBtn"))$("parBtn").onclick=async()=>{const r=await fetch("/api/parent/"+S,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({parent:$("par").value})}),d=await r.json().catch(()=>({})),ok=r.ok&&d.ok,m=$("pm");m.style.color=ok?"var(--g)":"var(--err)";m.textContent=ok?"保存しました。":(d.message||"保存できませんでした。");if(ok)setTimeout(()=>location.reload(),700)};
$("out").onclick=async()=>{await fetch("/api/logout",{method:"POST"});location.href="/login?g="+S};
let picked=[];
function render(){const el=$("fn");el.textContent="";
if(!picked.length){el.textContent="まだ選んでいません";return}
picked.forEach((f,i)=>{const row=document.createElement("div");row.style.cssText="display:flex;align-items:center;gap:10px;margin:8px 0";
if(f.type.startsWith("image/")){const im=document.createElement("img");im.src=URL.createObjectURL(f);im.style.cssText="width:64px;height:64px;object-fit:cover;border-radius:8px;margin:0";im.onload=()=>URL.revokeObjectURL(im.src);im.onerror=()=>im.remove();row.append(im)}
const nm=document.createElement("div");nm.style.cssText="flex:1;word-break:break-all";nm.textContent=f.name;
const b=document.createElement("button");b.type="button";b.textContent="取り消す";b.style.cssText="width:auto;margin:0;padding:8px 14px;font-size:18px;background:none;border:2px solid var(--err);color:var(--err);border-radius:10px";
b.onclick=()=>{picked.splice(i,1);render()};row.append(nm,b);el.append(row)})}
$("file").onchange=()=>{for(const f of $("file").files){if(picked.some(p=>p.name===f.name&&p.size===f.size&&p.lastModified===f.lastModified))continue;if(picked.length>=10){msg("一度に載せられるのは10個までです。");break}picked.push(f)}$("file").value="";render()};
async function shrink(f){if(!f.type.startsWith("image/"))return f;try{const b=await createImageBitmap(f),s=Math.min(1,2000/Math.max(b.width,b.height)),c=document.createElement("canvas");c.width=Math.round(b.width*s);c.height=Math.round(b.height*s);const x=c.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,c.width,c.height);x.drawImage(b,0,0,c.width,c.height);return await new Promise(r=>c.toBlob(r,"image/jpeg",.85))}catch(e){return f}}
$("send").onclick=async()=>{
const fs=picked.slice(),tx=$("text").value.trim();if(!fs.length&&!tx)return msg("文章を書くか、ファイルを選んでください。");
$("send").disabled=true;
try{const names=[];for(let i=0;i<fs.length;i++){msg("送っています… ("+(i+1)+"/"+fs.length+")",true);
const r=await fetch("/api/upload/"+S,{method:"POST",body:await shrink(fs[i])}),d=await r.json().catch(()=>({}));
if(!r.ok||!d.ok)throw new Error(d.message||"うまく載せられませんでした。");names.push(d.n)}
msg("まとめて載せています…",true);
const t0=$("title").value||(fs.length===1&&!tx?fs[0].name.replace(/\.[^.]*$/,""):"");
const r=await fetch("/api/post/"+S,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({title:t0,text:tx,files:names})}),d=await r.json().catch(()=>({}));
if(!r.ok||!d.ok)throw new Error(d.message||"うまく載せられませんでした。")
location.href=location.pathname+"?ok=1"}catch(e){msg(e.message)}finally{$("send").disabled=false}};
const QB=[["qv","見る側","/g/"+S],["qp","載せる側","/g/"+S+"/post"]];
QB.forEach(([id,label,path])=>{const b=$(id),box=$(id+"b");
b.onclick=()=>{const open=box.childNodes.length>0;
QB.forEach(([i2,l2])=>{$(i2+"b").textContent="";$(i2).textContent=l2+"のQRコードとリンク"});
if(open)return;
const u=location.origin+path,w=document.createElement("div");w.style.cssText="text-align:center;margin:12px 0";
const t=document.createElement("div");t.className="t";t.textContent=label+"のQRコード";w.append(t);
if(window.QRCode){const q=document.createElement("div");q.style.cssText="background:#fff;padding:12px;display:inline-block;margin:8px 0";w.append(q);new QRCode(q,{text:u,width:200,height:200})}
const a=document.createElement("div");a.style.cssText="word-break:break-all;font-size:18px;user-select:all";a.textContent=u;w.append(a);
const c=document.createElement("button");c.type="button";c.className="outline sm";c.textContent="リンクをコピー";
c.onclick=async()=>{try{await navigator.clipboard.writeText(u);c.textContent="コピーしました"}catch(e){c.textContent="コピーできません。上のリンクを長押ししてください"}};w.append(c);
box.append(w);b.textContent=label+"のQRコードを閉じる"}});
document.querySelectorAll("button[data-id]").forEach(b=>b.onclick=async()=>{
if(!confirm("この回覧板を削除します。よろしいですか?"))return;
const r=await fetch("/api/del/"+S,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:b.dataset.id})}),d=await r.json().catch(()=>({}));
if(r.ok&&d.ok)location.href=location.pathname;else msg(d.message||"削除できませんでした。")});`);
}

// ---- API: 投稿 + プッシュ通知一斉送信 ----
async function apiUpload(slug, req, env) {
  if (!await session(req, env, slug)) return needLogin();
  const buf = await req.arrayBuffer();
  if (!buf.byteLength) return json({ ok: false, message: "空のファイルです。" }, 400);
  if (buf.byteLength > MAX) return json({ ok: false, message: "ファイルが大きすぎます(1つ10MBまで)。" }, 413);
  const ext = detect(new Uint8Array(buf.slice(0, 8)));
  if (!ext) return json({ ok: false, message: "このファイルは載せられません。PDF・写真・Wordを選んでください。" }, 400);
  const n = crypto.randomUUID().replaceAll("-", "") + "." + ext;
  await env.FILES.put("f:" + n, buf, { metadata: { s: slug } });
  return json({ ok: true, n });
}
async function apiPost(slug, req, env, ctx) {
  const g = await session(req, env, slug);
  if (!g) return needLogin();
  const b = await req.json().catch(() => ({}));
  const text = String(b.text || "").trim().slice(0, 2000), names = Array.isArray(b.files) ? b.files.slice(0, 10) : [];
  const title = String(b.title || "").trim().slice(0, 100);
  if (!text && !names.length) return json({ ok: false, message: "文章かファイルを入れてください。" }, 400);
  for (const f of names) {
    const r = FN.test(f) ? await env.FILES.getWithMetadata("f:" + f, { type: "stream" }) : null;
    if (!r || !r.value || !r.metadata || r.metadata.s !== slug) return json({ ok: false, message: "ファイルが見つかりません。もう一度やり直してください。" }, 400);
  }
  const entry = names.length === 1 && !text
    ? { n: names[0], t: title || "回覧板", d: today(), ts: Date.now() }
    : { n: crypto.randomUUID().replaceAll("-", "") + ".txt", t: title || (text ? text.split("\n")[0].slice(0, 30) : "回覧板"), d: today(), ts: Date.now(),
        ...(text ? { b: text } : {}), ...(names.length ? { a: names } : {}) };
  const kids = (await groupList(env)).filter(x => x.p === slug);
  const idx = await env.FILES.get("i:" + slug, "json") || [];
  idx.unshift(entry);
  const old = idx.splice(KEEP);
  await env.FILES.put("i:" + slug, JSON.stringify(idx));
  await Promise.all([...old.flatMap(x => filesOf(x).map(f => env.FILES.delete("f:" + f))), dropReads(env, slug, old.map(x => x.n))]);

  // 新しい投稿を通知する(大グループの投稿は、配下の小グループの登録者にも届く)。失敗しても投稿は残す
  try { await enqueuePush(env, ctx, { slug, kids, title: `${g.name}の回覧板`, body: `新しい回覧「${entry.t}」が届きました` }); } catch (e) { console.error(e); }
  return json({ ok: true });
}

// ---- API: 削除（既読記録も一緒に削除） ----
async function apiDel(slug, req, env) {
  if (!await session(req, env, slug)) return needLogin();
  const b = await req.json().catch(() => ({}));
  const idx = await env.FILES.get("i:" + slug, "json") || [];
  const ent = idx.find(x => x.n === b.id);
  if (ent) {
    await Promise.all([
      ...filesOf(ent).map(f => env.FILES.delete("f:" + f)),
      dropReads(env, slug, [b.id]),
      env.FILES.put("i:" + slug, JSON.stringify(idx.filter(x => x.n !== b.id)))
    ]);
  }
  return json({ ok: true });
}

// ---- API: 通知購読の登録 ----
async function apiSub(slug, req, env) {
  const g = await env.FILES.get("g:" + slug, "json");
  if (!g) return json({ ok: false }, 404);
  const sub = await req.json().catch(() => null);
  const k = sub && sub.keys;
  if (!sub || !okEndpoint(sub.endpoint) || !k || !okKey(k.p256dh, 80, 100) || !okKey(k.auth, 20, 30)) return json({ ok: false, message: "この端末の通知は登録できません。" }, 400);
  const d = await db(env);
  const has = await d.prepare("SELECT 1 AS x FROM push_subs WHERE slug = ? AND endpoint = ?").bind(slug, sub.endpoint).all();
  if (!has.results.length) {
    // 新しい登録だけ、数と回数を制限する(週1回の自動の再登録=更新は、そのまま通す)
    const cap = g.p || g.k === "small" ? SUB_CAP_SMALL : SUB_CAP_BIG;
    const n = (await d.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE slug = ?").bind(slug).all()).results[0].n;
    if (n >= cap) return json({ ok: false, message: "このグループの通知の登録数が上限です。運営の方に連絡してください。" }, 429);
    if (!await rateOk(env, "sub:" + ipKey(req), SUB_RATE)) return json({ ok: false, message: "短い時間に登録が集中しています。しばらくしてからもう一度お試しください。" }, 429);
  }
  await d.prepare("INSERT INTO push_subs (slug, endpoint, p256dh, auth, ts) VALUES (?, ?, ?, ?, ?) ON CONFLICT (slug, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, ts = excluded.ts")
    .bind(slug, sub.endpoint, sub.keys.p256dh, sub.keys.auth, Date.now()).run();
  return json({ ok: true });
}

// ---- API: 「見ました」の記録と取得 ----
async function apiRead(slug, req, env) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || ""), uid = String(b.uid || "").slice(0, 64), name = String(b.name || "").trim().slice(0, 20);
  if (!id || !uid || !name) return json({ ok: false, message: "入力が足りません。" }, 400);
  const g = await env.FILES.get("g:" + slug, "json");
  if (!g) return json({ ok: false, message: "グループが見つかりません。" }, 404);
  let owner = null;
  if ((await env.FILES.get("i:" + slug, "json") || []).some(x => x.n === id)) owner = slug;
  else if (g.p && (await env.FILES.get("i:" + g.p, "json") || []).some(x => x.n === id)) owner = g.p;
  if (!owner) return json({ ok: false, message: "回覧板が見つかりません。" }, 404);

  const at = nowStr();
  const d = await db(env);
  // 同じ端末がもう一度押したときは、名前と時刻を更新する
  await d.prepare("INSERT INTO reads (owner, post, viewer, uid, name, at, ts) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (owner, post, viewer, uid) DO UPDATE SET name = excluded.name, at = excluded.at, ts = excluded.ts")
    .bind(owner, id, slug, uid, name, at, Date.now()).run();
  return json({ ok: true, name, at });
}

async function apiReads(slug, uid, env) {
  const g = await env.FILES.get("g:" + slug, "json");
  const mine = {};
  if (uid && g) {
    const d = await db(env);
    const r = await d.prepare("SELECT post, name, at FROM reads WHERE viewer = ? AND uid = ?").bind(slug, uid).all();
    for (const x of r.results) mine[x.post] = { name: x.name, at: x.at };
  }
  return json({ ok: true, mine });
}

// ---- 大グループの一覧と、小グループからの「大グループを選ぶ・変える」 ----
async function apiBigs(env) {
  const gl = await groupList(env);
  return json({ groups: gl.filter(x => !x.p && x.k !== "small").map(x => ({ s: x.s, n: x.n })) });
}
async function apiParent(slug, req, env) {
  const g = await session(req, env, slug);
  if (!g) return needLogin();
  if (g.k === "big") return json({ ok: false, message: "大グループは、ほかの大グループには入れません。" }, 400);
  const b = await req.json().catch(() => ({}));
  const parent = String(b.parent || "").trim();
  const gl = await groupList(env);
  if (parent) {
    const pg = await env.FILES.get("g:" + parent, "json");
    if (parent === slug || !pg || pg.p || pg.k === "small") return json({ ok: false, message: "その大グループは選べません。一覧から選び直してください。" }, 400);
    if (gl.some(x => x.p === slug)) return json({ ok: false, message: "このグループは大グループなので、ほかの大グループには入れません。" }, 400);
  }
  const { p: _old, ...rest } = g;
  await env.FILES.put("g:" + slug, JSON.stringify({ ...rest, ...(parent ? { p: parent } : {}) }));
  const gi = gl.findIndex(x => x.s === slug);
  if (gi >= 0) { const { p: _o, ...r2 } = gl[gi]; gl[gi] = { ...r2, ...(parent ? { p: parent } : {}) }; await env.FILES.put("gl", JSON.stringify(gl)); }
  return json({ ok: true });
}

async function file(n, env) {
  const ext = n.split(".")[1];
  if (!TYPES[ext]) return notFound();
  const body = await env.FILES.get("f:" + n, { type: "stream" });
  if (!body) return notFound();
  const h = { "content-type": TYPES[ext], "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" };
  if (ext.startsWith("doc")) h["content-disposition"] = `attachment; filename="kairan.${ext}"`;
  return new Response(body, { headers: h });
}

// ---- ロック・ログイン・グループ登録（元のまま） ----
const ipKey = req => { const ip = req.headers.get("cf-connecting-ip") || "?"; return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip; };
const fmt = m => m >= 60 ? Math.ceil(m / 60) + "時間" : m + "分";
const waitOf = l => l && l.until > Date.now() ? Math.ceil((l.until - Date.now()) / 6e4) : 0;
const lockMsg = m => `続けて間違えたため、ロックされています。あと${fmt(m)}ほどたってから、もう一度ためしてください。`;
async function miss(env, key, l, what) {
  const n = ((l && l.n) || 0) + 1, until = n % 5 ? (l && l.until) || 0 : Date.now() + Math.min(15 * 2 ** (n / 5 - 1), 60) * 6e4;
  await env.FILES.put(key, JSON.stringify({ n, until }), { expirationTtl: 86400 });
  const w = waitOf({ until });
  return w ? json({ ok: false, message: lockMsg(w) }, 429)
    : json({ ok: false, message: `${what}が違います。(あと${5 - n % 5}回間違えると、しばらく使えなくなります)` }, 403);
}

const loginPage = g => page("ログイン", `<h1>ログイン</h1><div class="c">
<label>グループID</label><input id="sl" value="${esc(g)}" autocomplete="username">
<label>合言葉</label><input id="pw" type="password" autocomplete="current-password">
<button id="go" type="button">ログイン</button><div id="m" style="color:var(--err)"></div></div>`, String.raw`
const $=i=>document.getElementById(i);
$("go").onclick=async()=>{const r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({slug:$("sl").value.trim(),pw:$("pw").value})}),d=await r.json().catch(()=>({}));
if(r.ok&&d.ok)location.href="/g/"+d.slug+"/post";else $("m").textContent=d.message||"ログインできませんでした。"};`);

async function apiLogin(req, env) {
  const b = await req.json().catch(() => ({})), slug = String(b.slug || "");
  const g = new RegExp(`^${SLUG}$`).test(slug) && env.ADMIN_PASS ? await env.FILES.get("g:" + slug, "json") : null;
  if (!g) return json({ ok: false, message: "グループIDか合言葉が違います。" }, 403);
  const lk = "l:" + slug + ":" + ipKey(req), l = await env.FILES.get(lk, "json"), w = waitOf(l);
  if (w) return json({ ok: false, message: lockMsg(w) }, 429);
  if (g.h !== await sha(slug + ":" + String(b.pw || ""))) return miss(env, lk, l, "グループIDか合言葉");
  if (l) await env.FILES.delete(lk);
  const exp = Date.now() + 30 * 864e5;
  return new Response(JSON.stringify({ ok: true, slug }), { headers: { "content-type": "application/json; charset=utf-8",
    "set-cookie": `s=${slug}.${exp}.${await hmac(env.ADMIN_PASS + g.h, slug + "." + exp)}; Path=/; Max-Age=${30 * 86400}; HttpOnly; Secure; SameSite=Lax` } });
}
const apiLogout = () => new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": "s=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" } });

const newPage = () => page("グループを登録", `<h1>グループを登録</h1><a class="b outline" href="/new/bulk" style="background:none;border:3px solid var(--g);color:var(--g);margin:0 0 16px">たくさんまとめて登録する</a><div style="color:var(--err);font-weight:bold;border:3px solid var(--err);border-radius:12px;padding:12px;margin-bottom:16px">【大事】グループIDと合言葉は、登録したあとに、あとから確認することができません。必ず紙やスマホのメモに書いて、保存してください。</div><div class="c">
<label>管理用の合言葉</label><input id="ad" type="password">
<label>グループID(半角の小文字英数字とハイフン、2〜30文字)</label><input id="sl" placeholder="例: 1-1">
<label>グループの名前</label><input id="nm" maxlength="40" placeholder="例: 1条1丁目">
<label>グループの種類</label><select id="kd" style="width:100%;font:inherit;padding:12px;border:2px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);margin:6px 0 14px"><option value="big">大グループ（地区全体など。ほかの大グループには入りません）</option><option value="small">小グループ（丁目・班など）</option></select>
<div id="pbox" style="display:none"><label>所属する大グループ(あとから選んでも変えてもOK)</label><select id="pa" style="width:100%;font:inherit;padding:12px;border:2px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);margin:6px 0 14px"><option value="">あとで選ぶ</option></select></div>
<label>載せる人用の合言葉(半角の英数字8〜20文字)</label><input id="pw" maxlength="20" autocomplete="off">
<button id="go" type="button">登録する</button><div id="m"></div></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>`, String.raw`
const $=i=>document.getElementById(i);
$("kd").onchange=()=>{$("pbox").style.display=$("kd").value==="small"?"block":"none"};
fetch("/api/bigs").then(r=>r.json()).then(d=>d.groups.forEach(g=>{const o=document.createElement("option");o.value=g.s;o.textContent=g.n+"（"+g.s+"）";$("pa").append(o)})).catch(()=>{});
$("go").onclick=async()=>{const r=await fetch("/api/new",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({admin:$("ad").value,slug:$("sl").value.trim(),name:$("nm").value.trim(),kind:$("kd").value,parent:$("kd").value==="small"?$("pa").value.trim():"",pw:$("pw").value})}),d=await r.json().catch(()=>({}));
const m=$("m"),ok=r.ok&&d.ok;m.style.color=ok?"var(--g)":"var(--err)";m.textContent="";
if(ok){const u=location.origin+"/g/"+d.slug;m.append("登録しました。");
const w=document.createElement("div");w.style.cssText="color:var(--err);font-weight:bold;border:3px solid var(--err);border-radius:12px;padding:12px;margin:12px 0;white-space:pre-wrap";w.textContent="【必ずメモしてください】\nグループID: "+d.slug+"\n合言葉: "+$("pw").value+"\nこの画面を閉じると、合言葉は見られません。紙やスマホのメモに保存してください。";m.append(w);
[["見る画面",u],["載せる画面",u+"/post"]].forEach(([n,h])=>{const p=document.createElement("div"),a=document.createElement("a");a.href=h;a.target="_blank";a.textContent=h;a.style.color="var(--g)";p.append(n+": ",a);
if(window.QRCode){const q=document.createElement("div");q.style.cssText="background:#fff;padding:12px;display:inline-block;margin:8px 0";p.append(document.createElement("br"),q);new QRCode(q,{text:h,width:180,height:180})}
m.append(p)})}
else m.textContent=d.message||"登録できませんでした。"};`);

async function apiNew(req, env) {
  const b = await req.json().catch(() => ({}));
  const lk = "l:~admin:" + ipKey(req), l = await env.FILES.get(lk, "json"), w = waitOf(l);
  if (w) return json({ ok: false, message: lockMsg(w) }, 429);
  if (!env.ADMIN_PASS || b.admin !== env.ADMIN_PASS) return miss(env, lk, l, "管理用の合言葉");
  if (l) await env.FILES.delete(lk);
  if (!new RegExp(`^${SLUG}$`).test(b.slug || "")) return json({ ok: false, message: "グループIDは半角の小文字英数字とハイフンで、2〜30文字にしてください。" }, 400);
  if (!b.name || b.name.length > 40) return json({ ok: false, message: "名前を40文字までで入れてください。" }, 400);
  if (!/^[A-Za-z0-9]{8,20}$/.test(String(b.pw || ""))) return json({ ok: false, message: "合言葉は、半角の英数字で8〜20文字にしてください。" }, 400);
  // 小グループとして登録する場合: つなげられない指定(自分自身・小グループ・小グループを持つグループ)はエラーにせず「選ばない」扱いにする
  // 大グループがまだ無くてもOK。あとから「載せる画面」で選べる
  const hasKids = (await groupList(env)).some(x => x.p === b.slug);
  const kind = hasKids || b.kind === "big" ? "big" : b.kind === "small" ? "small" : "";
  let parent = kind === "big" ? "" : String(b.parent || "").trim();
  if (parent) {
    const pg = await env.FILES.get("g:" + parent, "json");
    if (parent === b.slug || !pg || pg.p || pg.k === "small" || (await groupList(env)).some(x => x.p === b.slug)) parent = "";
  }
  await env.FILES.put("g:" + b.slug, JSON.stringify({ name: b.name, h: await sha(b.slug + ":" + b.pw), ...(parent ? { p: parent } : {}), ...(kind ? { k: kind } : {}) }));
  const gl = await groupList(env), gi = gl.findIndex(x => x.s === b.slug);
  const gent = { s: b.slug, n: b.name, ...(parent ? { p: parent } : {}), ...(kind ? { k: kind } : {}) };
  if (gi < 0) gl.push(gent); else gl[gi] = gent;
  await env.FILES.put("gl", JSON.stringify(gl));
  const ks = await env.FILES.list({ prefix: "l:" + b.slug + ":" });
  await Promise.all(ks.keys.map(k => env.FILES.delete(k.name)));
  return json({ ok: true, slug: b.slug });
}

// ---- グループのまとめ登録 (/new/bulk) ----
// 1回に書き込める件数。KVへの書き込みは1件ごとに外部アクセス1回と数えられ、無料プランは1リクエストあたり50回まで。
// (1件=1回 + 一覧の読み書きなど約6回) なので、無料プランでは40件が上限。有料(Pro)にしたら 200 くらいまで上げてよい。
// ※ 画面側(bulkPage 内の CH)も同じ値にそろえること
const BULK_MAX = 40, BULK_DRY = 300, PW_LEN = 10;
const PW_CHARS = "abcdefghjkmnpqrstuvwxyz23456789"; // 間違えやすい i l o 0 1 は使わない
const KINDS = { "": "", "大": "big", "大グループ": "big", big: "big", "小": "small", "小グループ": "small", small: "small" };
const nf = s => String(s ?? "").normalize("NFKC").trim();
const nostore = o => new Response(JSON.stringify(o), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

// 貼り付けられた行を検査して、どう登録するかを決める(確認のときも、登録のときも同じ処理を使う)
function bulkPlan(rows, gl) {
  const have = new Map(gl.map(x => [x.s, x])), seen = new Set(), re = new RegExp(`^${SLUG}$`);
  const out = rows.map((r, i) => {
    r = r || {};
    const o = { i, slug: nf(r.slug).toLowerCase(), name: String(r.name ?? "").trim(), pw: nf(r.pw).toLowerCase(), parent: nf(r.parent).toLowerCase(), st: "new" };
    const kd = KINDS[nf(r.kind).toLowerCase()];
    if (!re.test(o.slug)) return { ...o, st: "error", msg: "グループIDは半角の小文字英数字とハイフンで、2〜30文字にしてください。" };
    if (seen.has(o.slug)) return { ...o, st: "error", msg: "同じグループIDが、貼り付けた一覧の中に2回あります。" };
    seen.add(o.slug);
    if (have.has(o.slug)) return { ...o, st: "exists", msg: "すでに登録されているので、飛ばします。" };
    if (!o.name || o.name.length > 40) return { ...o, st: "error", msg: "名前は1〜40文字にしてください。" };
    if (kd === undefined) return { ...o, st: "error", msg: "種類は「大」か「小」を入れるか、空欄にしてください。" };
    if (o.pw && !/^[a-z0-9]{8,20}$/.test(o.pw)) return { ...o, st: "error", msg: "合言葉は半角の英数字で、8〜20文字にしてください。(空欄なら自動で作ります)" };
    return { ...o, k: kd };
  });
  const news = out.filter(o => o.st === "new"), bySlug = new Map(news.map(o => [o.slug, o]));
  // 所属先: すでにある大グループか、同じ一覧の中の大グループだけ選べる。選べないときは「所属なし」にして知らせる(あとから選べる)
  for (const o of news) {
    if (!o.parent) continue;
    if (o.k === "big") { o.warn = "大グループなので、所属先は使いません。"; o.parent = ""; continue; }
    const e = have.get(o.parent), b = bySlug.get(o.parent);
    const ok = o.parent !== o.slug && (e ? !e.p && e.k !== "small" : !!b && !b.parent && b.k !== "small");
    if (!ok) { o.warn = "所属先「" + o.parent + "」は大グループとして選べないので、所属なしにします。(あとから選べます)"; o.parent = ""; }
  }
  // 配下に小グループがある行は、種類が空欄でも大グループにする
  const kids = new Set(news.filter(o => o.parent).map(o => o.parent));
  for (const o of news) if (kids.has(o.slug)) o.k = "big";
  return out;
}

async function apiBulk(req, env) {
  const b = await req.json().catch(() => ({}));
  const lk = "l:~admin:" + ipKey(req), l = await env.FILES.get(lk, "json"), w = waitOf(l);
  if (w) return json({ ok: false, message: lockMsg(w) }, 429);
  if (!env.ADMIN_PASS || b.admin !== env.ADMIN_PASS) return miss(env, lk, l, "管理用の合言葉");
  if (l) await env.FILES.delete(lk);
  const rows = Array.isArray(b.rows) ? b.rows : [], dry = b.dry === true, max = dry ? BULK_DRY : BULK_MAX;
  if (!rows.length || rows.length > max) return json({ ok: false, message: `一度に扱えるのは1〜${max}件です。` }, 400);
  const gl = await groupList(env), plan = bulkPlan(rows, gl);
  const cnt = s => plan.filter(x => x.st === s).length, sum = { n: cnt("new"), ex: cnt("exists"), er: cnt("error") };
  const view = x => ({ i: x.i, slug: x.slug, name: x.name, st: x.st, k: x.k || "", p: x.parent || "", ...(x.msg ? { msg: x.msg } : {}), ...(x.warn ? { warn: x.warn } : {}) });
  if (dry) return nostore({ ok: true, ...sum, rows: plan.map(view) });
  if (sum.er) return json({ ok: false, message: "エラーの行があります。「確認する」からやり直してください。" }, 400);
  const news = plan.filter(x => x.st === "new");
  for (const x of news) x.pw = x.pw || Array.from(crypto.getRandomValues(new Uint8Array(PW_LEN)), v => PW_CHARS[v % PW_CHARS.length]).join("");
  await Promise.all(news.map(async x => env.FILES.put("g:" + x.slug, JSON.stringify({ name: x.name, h: await sha(x.slug + ":" + x.pw), ...(x.parent ? { p: x.parent } : {}), ...(x.k ? { k: x.k } : {}) }))));
  // 一覧(gl)は、最後に1回だけ書く
  if (news.length) await env.FILES.put("gl", JSON.stringify([...gl, ...news.map(x => ({ s: x.slug, n: x.name, ...(x.parent ? { p: x.parent } : {}), ...(x.k ? { k: x.k } : {}) }))]));
  return nostore({ ok: true, ...sum, rows: plan.map(x => ({ ...view(x), ...(x.st === "new" ? { pw: x.pw } : {}) })) });
}

const bulkPage = () => page("グループをまとめて登録", `<style>main{max-width:1000px}
.tb{width:100%;min-width:920px;border-collapse:collapse;font-size:18px}
.tb th{text-align:left;font-size:16px;color:var(--s);padding:4px 6px;white-space:nowrap;font-weight:bold}
.tb td{padding:6px 4px;vertical-align:top;border-top:1px solid var(--line)}
.tb td.n{color:var(--s);padding-top:16px}
.tb input,.tb select{width:100%;margin:0;padding:8px;font-size:18px;border:2px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)}
.tb select:disabled{opacity:.5}
.tb tr.er input,.tb tr.er select{border-color:var(--err)}
.tb .st{min-width:64px;font-size:17px;white-space:nowrap}
.tb tr.nt td{border-top:0;padding:0 4px 8px 34px;font-size:16px}
.tb tr.ex input,.tb tr.ex select{opacity:.55}</style>
<h1>グループをまとめて登録</h1><div style="color:var(--err);font-weight:bold;border:3px solid var(--err);border-radius:12px;padding:12px;margin-bottom:16px">【大事】合言葉は、登録したあとに、あとから確認することができません。登録が終わったら、必ず「CSVを保存」してください。</div>
<div class="c"><label>管理用の合言葉</label><input id="ad" type="password"></div>
<div id="ed" class="c" style="padding:10px"><div style="overflow-x:auto"><table class="tb"><thead><tr><th>#</th><th style="min-width:120px">グループID<br><span style="font-weight:normal">(半角英数字とハイフン)</span></th><th style="min-width:150px">名前</th><th style="min-width:140px">種類</th><th style="min-width:190px">所属する大グループ</th><th style="min-width:130px">合言葉<br><span style="font-weight:normal">(半角英数字・空欄なら自動)</span></th><th style="min-width:64px">状態</th><th style="min-width:44px"></th></tr></thead><tbody id="tb"></tbody></table></div>
<div class="d" style="margin-top:10px">一番下の行に入力すると、次の行が自動で増えます。Excelやスプレッドシートからコピーして、表の「グループID」の欄に貼り付けると、まとめて入ります。(列の順番: グループID / 名前 / 種類(大か小) / 所属する大グループのID / 合言葉)</div>
<button id="ck" type="button">確認する</button><div id="m"></div></div><div id="pv"></div><div id="rs"></div>`, String.raw`
const $=i=>document.getElementById(i),tb=$("tb");
const CH=40; // 1回に送る件数(サーバーの BULK_MAX と同じ値にする)
let big=[],res=[];
const KN={big:"大",small:"小","":"-"};
const mk=(t,o)=>Object.assign(document.createElement(t),o||{});
const clean=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g,""); // 合言葉用(半角英数字のみ)
const cleanId=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/[^a-z0-9-]/g,""); // ID用(ハイフンも可)
const csv=a=>a.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(",")).join("\r\n");
function dl(name,text){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["﻿"+text],{type:"text/csv"}));a.download=name;document.body.append(a);a.click();a.remove()}
async function call(body){const r=await fetch("/api/new-bulk",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return{r,d:await r.json().catch(()=>({}))}}
const R=()=>[...tb.rows].filter(t=>t._r);
function num(){R().forEach((t,i)=>{t._r.no.textContent=i+1})}
function changed(){$("pv").textContent="";tb.querySelectorAll("tr.nt").forEach(t=>t.remove());R().forEach(t=>{t._r.st.textContent="";t.classList.remove("er","ex")})}
// 所属する大グループの選択肢: すでに登録済みの大グループ + この表で「大グループ」にした行
function rebuild(){
const here=R().map(t=>t._r).filter(r=>r.kd.value==="big"&&r.id.value.length>=2).map(r=>({s:r.id.value,n:r.nm.value.trim()}));
const seen=new Set(),list=[];big.concat(here).forEach(x=>{if(!seen.has(x.s)){seen.add(x.s);list.push(x)}});
R().forEach(t=>{const r=t._r,own=r.id.value,isBig=r.kd.value==="big";
r.pa.textContent="";r.pa.append(new Option("なし(あとで選べます)",""));
list.forEach(x=>{if(x.s!==own)r.pa.append(new Option((x.n||"名前なし")+"("+x.s+")",x.s))});
if(r.parent&&!list.some(x=>x.s===r.parent&&x.s!==own))r.pa.append(new Option("見つかりません: "+r.parent,r.parent));
r.pa.value=isBig?"":r.parent;r.pa.disabled=isBig})}
function fill(tr,t){const rows=[];
t.replace(/[\r\n]+$/,"").split(/\r?\n/).forEach(l=>{if(!l.trim())return;
const c=(l.indexOf("\t")>=0?l.split("\t"):l.split(/,|，/)).map(x=>x.trim().replace(/^"(.*)"$/,"$1"));
rows.push({slug:c[0]||"",name:c[1]||"",kind:/^(大|big)/i.test(c[2]||"")?"big":"small",parent:String(c[3]||"").normalize("NFKC").toLowerCase().trim(),pw:c[4]||""})});
if(rows.length&&/^(グループid|id|slug)$/i.test(rows[0].slug))rows.shift();
let i=R().indexOf(tr);
rows.forEach(v=>{if(i>=R().length)addRow();const r=R()[i++]._r;r.id.value=cleanId(v.slug);r.nm.value=v.name;r.kd.value=v.kind;r.parent=v.kind==="big"?"":v.parent;r.pw.value=clean(v.pw)});
ensure();rebuild();changed()}
function addRow(v){v=v||{};const tr=tb.insertRow(),r={parent:v.parent||""};tr._r=r;const td=()=>tr.insertCell();
r.no=td();r.no.className="n";
r.id=mk("input",{maxLength:30,value:cleanId(v.slug),placeholder:"例: kikusui"});r.id.setAttribute("inputmode","latin");r.id.setAttribute("autocapitalize","off");r.id.autocomplete="off";td().append(r.id);
r.nm=mk("input",{maxLength:40,value:v.name||"",placeholder:"例: 菊水地区"});td().append(r.nm);
r.kd=mk("select");[["small","小グループ"],["big","大グループ"]].forEach(a=>r.kd.append(new Option(a[1],a[0])));r.kd.value=v.kind==="big"?"big":"small";td().append(r.kd);
r.pa=mk("select");td().append(r.pa);
r.pw=mk("input",{maxLength:20,value:clean(v.pw),placeholder:"空欄なら自動"});r.pw.setAttribute("inputmode","latin");r.pw.setAttribute("autocapitalize","off");r.pw.autocomplete="off";td().append(r.pw);
r.st=td();r.st.className="st";
const x=mk("button",{type:"button",textContent:"×",title:"この行を消す",className:"r sm"});x.style.cssText="margin:0;padding:6px 12px;font-size:20px";x.onclick=()=>{tr.remove();ensure();num();rebuild();changed()};td().append(x);
const fix=(el,f)=>{const c=f(el.value);if(c!==el.value)el.value=c};
r.id.oninput=e=>{if(!e.isComposing)fix(r.id,cleanId);rebuild();changed();ensure()};r.id.onchange=()=>{fix(r.id,cleanId);rebuild();ensure()};
r.pw.oninput=e=>{if(!e.isComposing)fix(r.pw,clean);changed();ensure()};r.pw.onchange=()=>{fix(r.pw,clean);ensure()};
r.nm.oninput=()=>{rebuild();changed();ensure()};
r.kd.onchange=()=>{if(r.kd.value==="big")r.parent="";rebuild();changed()};
r.pa.onchange=()=>{r.parent=r.pa.value;changed()};
[r.id,r.nm,r.pw].forEach(el=>{el.onpaste=e=>{const t=(e.clipboardData||window.clipboardData).getData("text").replace(/[\r\n]+$/,"");if(!/[\n\t]/.test(t))return;e.preventDefault();fill(tr,t)}});
num();rebuild()}
function ensure(){const rs=R(),l=rs[rs.length-1];if(!l||l._r.id.value||l._r.nm.value||l._r.pw.value)addRow()}
function collect(){const out=[],map=[];
R().forEach(t=>{const r=t._r,slug=r.id.value.trim(),name=r.nm.value.trim(),pw=r.pw.value.trim();
if(!slug&&!name&&!pw)return;
out.push({slug,name,kind:r.kd.value,parent:r.kd.value==="big"?"":r.parent,pw});map.push(t)});
return{out,map}}
$("ck").onclick=async()=>{const m=$("m");m.style.color="var(--err)";m.textContent="";changed();
const{out,map}=collect();
if(!out.length){m.textContent="表に、1行以上書いてください。";return}
if(!$("ad").value){m.textContent="管理用の合言葉を入れてください。";return}
$("ck").disabled=true;
try{const{r,d}=await call({admin:$("ad").value,dry:true,rows:out});
if(!r.ok||!d.ok){m.textContent=d.message||"確認できませんでした。";return}
show(d,out,map)}catch(e){m.textContent="うまくいきませんでした。もう一度ためしてください。"}finally{$("ck").disabled=false}};
function show(d,out,map){const pv=$("pv");pv.textContent="";
d.rows.forEach(x=>{const tr=map[x.i],st=tr._r.st,bad=x.st==="error",col=bad?"var(--err)":x.st==="exists"?"var(--s)":"var(--g)";st.textContent="";
const b=mk("div",{textContent:bad?"エラー":x.st==="exists"?"登録済み":"新規"});b.style.cssText="font-weight:bold;color:"+col;st.append(b);
const note=x.msg||x.warn;if(note){const nr=mk("tr",{className:"nt"}),nc=nr.insertCell();nc.colSpan=8;nc.textContent=(bad?"エラー: ":x.st==="exists"?"登録済み: ":"注意: ")+note;nc.style.color=bad?"var(--err)":"var(--s)";if(bad)nc.style.fontWeight="bold";tr.after(nr)}
if(bad)tr.classList.add("er");if(x.st==="exists")tr.classList.add("ex")});
const c=mk("div",{className:"c"});c.append(mk("div",{className:"t",textContent:"新規 "+d.n+"件 / 登録済み(飛ばします) "+d.ex+"件 / エラー "+d.er+"件"}));
if(d.er){const e=mk("div",{textContent:"赤くなっている行を直して、もう一度「確認する」を押してください。"});e.style.cssText="color:var(--err);font-weight:bold;margin-top:8px";c.append(e)}
else if(d.n){const b=mk("button",{id:"rg",type:"button",textContent:"この内容で登録する("+d.n+"件)"});b.onclick=()=>reg(d,out);c.append(b)}
pv.append(c)}
async function reg(d,out){const m=$("m"),b=$("rg");b.disabled=true;$("ck").disabled=true;m.style.color="var(--err)";m.textContent="登録しています…";
// 大グループを先に登録する(所属先が先に登録されている必要があるため)
const todo=d.rows.filter(x=>x.st==="new").sort((p,q)=>(q.k==="big")-(p.k==="big")).map(x=>out[x.i]);
let fail="";
for(let i=0;i<todo.length;i+=CH){
try{const{r,d:q}=await call({admin:$("ad").value,rows:todo.slice(i,i+CH)});
if(!r.ok||!q.ok){fail=q.message||"登録できませんでした。";break}
q.rows.forEach(x=>{if(x.st==="new")res.push(x)})}catch(e){fail="うまくいきませんでした。";break}}
$("ck").disabled=false;m.textContent="";$("pv").textContent="";
if(!fail)$("ed").style.display="none";
done(fail)}
function done(fail){const rs=$("rs");rs.textContent="";
const c=mk("div",{className:"c"}),h=mk("div",{className:"t",textContent:fail?"途中で止まりました: "+fail+"(登録できた"+res.length+"件の合言葉は、下に出ています。続きは、表を直して「確認する」からやり直せます)":res.length+"件、登録しました。"});h.style.color=fail?"var(--err)":"var(--g)";c.append(h);
if(res.length){const w=mk("div",{textContent:"この画面を閉じると、合言葉は見られません。必ず「CSVを保存」を押してください。"});w.style.cssText="color:var(--err);font-weight:bold;border:3px solid var(--err);border-radius:12px;padding:12px;margin:12px 0";c.append(w);
const o=location.origin,all=[["グループID","名前","種類","所属","合言葉","見る画面","載せる画面"]].concat(res.map(x=>[x.slug,x.name,KN[x.k],x.p,x.pw,o+"/g/"+x.slug,o+"/g/"+x.slug+"/post"]));
const b1=mk("button",{type:"button",textContent:"CSVを保存"});b1.onclick=()=>dl("groups-"+new Date().toISOString().slice(0,10)+".csv",csv(all));c.append(b1);
const b2=mk("button",{type:"button",className:"outline",textContent:"表をコピー(スプレッドシートに貼れます)"});b2.onclick=async()=>{try{await navigator.clipboard.writeText(all.map(r=>r.join("\t")).join("\n"));b2.textContent="コピーしました"}catch(e){b2.textContent="コピーできませんでした。CSVを保存してください"}};c.append(b2);
const t=mk("table");t.style.cssText="width:100%;border-collapse:collapse;font-size:18px;margin-top:12px";
res.forEach(x=>{const tr=t.insertRow();tr.style.borderTop="1px solid var(--line)";[x.slug,x.name,KN[x.k]+(x.p?" → "+x.p:""),x.pw].forEach((v,i)=>{const td=tr.insertCell();td.style.cssText="padding:6px 8px;vertical-align:top;word-break:break-all";td.textContent=v;if(i===3)td.style.fontWeight="bold"})});c.append(t)}
rs.append(c);window.scrollTo(0,0)}
fetch("/api/bigs").then(r=>r.json()).then(d=>{big=d.groups||[];rebuild()}).catch(()=>{});
for(let i=0;i<3;i++)addRow();`);

// ---- グループ検索(トップページ) ----
// グループの一覧は "gl" というキーにまとめて持つ(最初の1回だけ、保存済みのグループから作る)
async function groupList(env) {
  let gl = await env.FILES.get("gl", "json");
  if (!gl) {
    gl = [];
    let cursor;
    do {
      const r = await env.FILES.list({ prefix: "g:", cursor });
      for (const k of r.keys) { const g = await env.FILES.get(k.name, "json"); if (g) gl.push({ s: k.name.slice(2), n: g.name, ...(g.p ? { p: g.p } : {}), ...(g.k ? { k: g.k } : {}) }); }
      cursor = r.list_complete ? null : r.cursor;
    } while (cursor);
    await env.FILES.put("gl", JSON.stringify(gl));
  }
  return gl;
}
async function apiGroups(u, env) {
  const q = (u.searchParams.get("q") || "").trim().toLowerCase().slice(0, 40);
  if (!q) return json({ groups: [] });
  const gl = await groupList(env);
  return json({ groups: gl.filter(x => x.n.toLowerCase().includes(q) || x.s.includes(q)).slice(0, 20).map(x => ({ ...x, pn: x.p ? (gl.find(y => y.s === x.p) || {}).n : undefined })) });
}
const home = () => page("回覧板", `<h1>回覧板</h1><div class="c">
<label>グループの名前でさがす</label><input id="q" placeholder="例: 1条1丁目" autocomplete="off">
<div id="n" class="d"></div><div id="r"></div></div>`, String.raw`
const $=i=>document.getElementById(i);let t;
$("q").oninput=()=>{clearTimeout(t);t=setTimeout(go,300)};
async function go(){const q=$("q").value.trim(),r=$("r"),n=$("n");
if(!q){r.textContent="";n.textContent="";return}
try{const d=await(await fetch("/api/groups?q="+encodeURIComponent(q))).json();
if(q!==$("q").value.trim())return;
r.textContent="";n.textContent=d.groups.length?d.groups.length+"件見つかりました":"見つかりません。";
d.groups.forEach(g=>{const a=document.createElement("a");a.className="b";a.href="/g/"+g.s;a.textContent=g.n+(g.pn?"（"+g.pn+"）":"");r.append(a)})}
catch(e){n.textContent="うまくいきませんでした。もう一度ためしてください。"}}`);

// ---- タブのアイコン(菊水地区 電子回覧版のマーク) ----
const ICON_B64 = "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";
const icon = () => new Response(Uint8Array.from(atob(ICON_B64), c => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });

// ---- 短い時間に何度もアクセスされたら止める(ボットやいたずら対策) ----
// 設定は wrangler.jsonc の ratelimits。設定がないときや、確認に失敗したときは、止めずに通す
const limitClass = (p, post) =>
  p === "/api/login" || p === "/api/new" || p === "/api/new-bulk" ? "RL_LOGIN"
  : post && p.startsWith("/api/") ? "RL_WRITE"
  : /^\/(f\/|icon\.png|favicon\.ico|sw\.js)/.test(p) || p.endsWith("/manifest.json") ? null
  : "RL_PAGE";
async function overLimit(env, name, key) {
  const rl = env[name];
  if (!rl) return false;
  try { return !(await rl.limit({ key })).success; } catch (e) { console.error("ratelimit", e); return false; }
}
function tooMany(p) {
  const msg = "短い時間にたくさんアクセスされたため、1分ほど待ってから、もう一度ためしてください。";
  if (p.startsWith("/api/")) return new Response(JSON.stringify({ ok: false, message: msg }), { status: 429, headers: { "content-type": "application/json; charset=utf-8", "retry-after": "60" } });
  const h = page("しばらくお待ちください", `<h1>しばらくお待ちください</h1><div class="c"><div class="t">${msg}</div></div>`);
  return new Response(h.body, { status: 429, headers: { ...Object.fromEntries(h.headers), "retry-after": "60" } });
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname, post = req.method === "POST";
    try {
      let r;
      const cls = limitClass(p, post);
      if (cls && await overLimit(env, cls, ipKey(req))) return tooMany(p);
      if (p === "/") return await home();
      if (p === "/api/groups") return await apiGroups(u, env);
      if (p === "/api/bigs") return await apiBigs(env);
      if (p === "/icon.png" || p === "/favicon.ico") return await icon();
      if (p === "/sw.js") return await swScript();
      if (p === "/new") return await newPage();
      if (p === "/new/bulk") return await bulkPage();
      if (p === "/login") return await loginPage(u.searchParams.get("g") || "");
      if (p === "/api/login" && post) return await apiLogin(req, env);
      if (p === "/api/logout" && post) return await apiLogout();
      if (p === "/api/new" && post) return await apiNew(req, env);
      if (p === "/api/new-bulk" && post) return await apiBulk(req, env);
      if ((r = new RegExp(`^/g/(${SLUG})/?$`).exec(p))) return await view(r[1], env);
      if ((r = new RegExp(`^/g/(${SLUG})/manifest\\.json$`).exec(p))) return await manifest(r[1], env);
      if ((r = new RegExp(`^/g/(${SLUG})/post/?$`).exec(p))) return await postPage(r[1], env, u.searchParams.has("ok"), req);
      if (post && (r = new RegExp(`^/api/upload/(${SLUG})$`).exec(p))) return await apiUpload(r[1], req, env);
      if (post && (r = new RegExp(`^/api/post/(${SLUG})$`).exec(p))) return await apiPost(r[1], req, env, ctx);
      if (post && (r = new RegExp(`^/api/del/(${SLUG})$`).exec(p))) return await apiDel(r[1], req, env);
      if (post && (r = new RegExp(`^/api/sub/(${SLUG})$`).exec(p))) return await apiSub(r[1], req, env);
      if (post && (r = new RegExp(`^/api/parent/(${SLUG})$`).exec(p))) return await apiParent(r[1], req, env);
      if (post && (r = new RegExp(`^/api/read/(${SLUG})$`).exec(p))) return await apiRead(r[1], req, env);
      if (!post && (r = new RegExp(`^/api/reads/(${SLUG})$`).exec(p))) return await apiReads(r[1], u.searchParams.get("uid") || "", env);
      if ((r = /^\/f\/([0-9a-f]{32}\.[a-z]+)$/.exec(p))) return await file(r[1], env);
    } catch (e) {
      console.error(p, e);
      const detail = String((e && e.message) || e).slice(0, 160);
      if (p.startsWith("/api/")) return json({ ok: false, message: "うまくいきませんでした。もう一度ためしてください。", detail }, 500);
      const h = page("うまくいきませんでした", `<h1>うまくいきませんでした</h1><div class="c"><div class="t">しばらくしてから、もう一度ひらいてください。</div><div class="d" style="margin-top:8px">運営の方へ: ${esc(detail)}</div></div>`);
      return new Response(h.body, { status: 500, headers: h.headers });
    }
    return notFound();
  },
  // Queue から呼ばれる: 積まれた送り先のかたまりを、順番に送る
  async queue(batch, env) {
    for (const msg of batch.messages) {
      try { await pushChunk(env, msg.body); msg.ack(); }
      catch (e) { console.error(e); msg.retry({ delaySeconds: 30 }); }
    }
  },
};
