/* TK Portfolio — หลังบ้านจัดการเนื้อหา (back-office)
   ------------------------------------------------------------------
   โหลดเฉพาะตอนเจ้าของเว็บเปิดใช้ (แตะรูปโปรไฟล์ 5 ครั้ง → จัดการเนื้อหา) คนที่เข้าชมเว็บทั่วไปไม่ได้โหลดไฟล์นี้
   ไฟล์นี้ไม่มีรหัสผ่านหรือ token ใด ๆ — ทุกคำสั่งส่งไปที่ Apps Script ซึ่งตรวจรหัสผ่านและถือ token ของ GitHub ไว้เอง
   ขั้นตอน: แก้ไขในหน้านี้ → กด "บันทึกขึ้นเว็บ" → อัปโหลดรูป/ไฟล์ทีละไฟล์ → บันทึกทุกอย่างขึ้น GitHub ครั้งเดียว
            → GitHub Pages อัปเดตเว็บเองภายใน 1–2 นาที (หน้านี้คอยเช็กแล้วบอกเมื่อขึ้นเว็บจริง) */
(function () {
"use strict";
if (window.TKAdmin) return;

const HOOK = window.TK_ADMIN || {};
const API = HOOK.api || "";
const BASE = location.href.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
const TH = p => String(p || "").replace(/^images\/(photos|certs)\//, "images/thumbs/$1/");
const MAX_MB = 20;

/* ---------------- small helpers ---------------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const clone = o => JSON.parse(JSON.stringify(o));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = () => Math.random().toString(36).slice(2, 6).padEnd(4, "0");
const pad = n => String(n).padStart(2, "0");
/* the site reads every "posted" time as Thai time (UTC+7), whatever the device's own clock zone */
const nowLocal = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16);
const ymd = () => nowLocal().slice(0, 10).replace(/-/g, "");
const slug = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9\s_-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const THM = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const ENM = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtShort = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ""); return m ? `โพสต์ ${+m[3]} ${THM[m[2] - 1]} ${String(+m[1] + 543).slice(2)}` : ""; };
const fmtPosted = s => { const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(s || ""); return m ? `${+m[3]} ${THM[m[2] - 1]} ${+m[1] + 543} · ${m[4]}:${m[5]} น.` : "ยังไม่ระบุเวลาโพสต์"; };
const thOf = o => o == null ? "" : typeof o === "string" ? o : (o.th || o.en || "");
const isImg = p => /\.(jpe?g|png|webp|gif)$/i.test(p || "");
const fname = p => String(p || "").split("/").pop();
const getP = (o, path) => path.split(".").reduce((a, k) => a == null ? undefined : a[k], o);
function setP(o, path, v) {
  const ks = path.split("."); let a = o;
  for (let i = 0; i < ks.length - 1; i++) {
    if (a[ks[i]] == null || typeof a[ks[i]] !== "object") a[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {};
    a = a[ks[i]];
  }
  if (v === undefined) { if (Array.isArray(a)) a[ks[ks.length - 1]] = undefined; else delete a[ks[ks.length - 1]]; }
  else a[ks[ks.length - 1]] = v;
}
const bi = (th, en) => ({ th: th || "", en: en || "" });
function err(code, data) { const e = new Error(code); e.code = code; e.data = data; return e; }

/* text typed in the back-office is shown by the site as HTML, so < > " are swapped for look-alike characters */
const cleanText = s => String(s).trim().replace(/</g, "‹").replace(/>/g, "›").replace(/"([^"\n]*)"/g, "“$1”").replace(/"/g, "”");
const TEXT_KEYS = new Set(["th", "en", "tags", "skills", "year", "icon", "len", "handle"]);
function cleanAll(v, key) {
  if (typeof v === "string") return TEXT_KEYS.has(key) ? cleanText(v) : v.trim();
  if (Array.isArray(v)) return v.map(x => cleanAll(x, key));
  if (v && typeof v === "object") { const o = {}; for (const k in v) if (v[k] !== undefined) o[k] = cleanAll(v[k], k); return o; }
  return v;
}

/* ---------------- state ---------------- */
const S = {
  token: "", content: null, orig: "", sha: "", pend: new Map(), log: [],
  view: null, stack: [], root: null, busy: false, pub: null, modal: null, closing: false, protect: null
};
const dirty = () => !!S.content && JSON.stringify(S.content) !== S.orig;

function tokGet() { try { const o = JSON.parse(localStorage.getItem("tk_adm") || "null"); if (o && o.t && o.exp > Date.now()) return o.t; } catch (e) {} return ""; }
function tokSet(t, hours) { try { if (t) localStorage.setItem("tk_adm", JSON.stringify({ t, exp: Date.now() + (hours || 6) * 3600e3 - 300e3 })); else localStorage.removeItem("tk_adm"); } catch (e) {} }

/* ---------------- talking to the Apps Script back-end ---------------- */
const MSG = {
  network: "ต่ออินเทอร์เน็ตไม่ได้ — ตรวจเน็ตแล้วลองใหม่",
  bad_response: "หลังบ้านตอบกลับผิดรูปแบบ — ตรวจว่า URL ของ Apps Script ถูกต้อง และ Deploy เป็น Web app แบบ \"ทุกคน\" แล้ว",
  wrong_password: "รหัสผ่านไม่ถูกต้อง",
  locked: "ใส่รหัสผิดหลายครั้ง ระบบล็อกไว้ 15 นาที — รอแล้วลองใหม่",
  not_configured: "หลังบ้านยังตั้งค่าไม่ครบ — ตรวจ ADMIN_PASSWORD (อย่างน้อย 10 ตัว) และ GITHUB_TOKEN ใน Script properties",
  github_auth: "GitHub ไม่ยอมรับ token (อาจหมดอายุหรือสิทธิ์ไม่พอ) — สร้าง token ใหม่แล้วใส่แทนใน Script properties",
  github_not_found: "หา repo บน GitHub ไม่เจอ — ตรวจชื่อ repo และสิทธิ์ของ token",
  github: "GitHub มีปัญหาชั่วคราว — ลองใหม่อีกครั้ง",
  conflict: "มีการบันทึกจากเครื่องอื่นหลังจากที่เปิดหลังบ้านนี้",
  busy: "มีการบันทึกอีกอันกำลังทำงาน — รอสักครู่แล้วลองใหม่",
  invalid_content: "ข้อมูลไม่ครบหรือไม่ถูกต้อง",
  bad_path: "ชื่อไฟล์ไม่ถูกต้อง",
  bad_file: "ไฟล์เสียหรือว่างเปล่า",
  file_too_big: "ไฟล์ใหญ่เกิน " + MAX_MB + " MB",
  translate_quota: "วันนี้ใช้การแปลอัตโนมัติครบโควตาแล้ว — พิมพ์ภาษาอังกฤษเอง หรือรอพรุ่งนี้",
  translate_failed: "แปลไม่สำเร็จ — ลองใหม่อีกครั้ง",
  too_long: "ข้อความยาวเกินไปสำหรับการแปล (เกิน 5,000 ตัวอักษร)",
  auth: "หมดเวลาเข้าสู่ระบบ — ใส่รหัสผ่านอีกครั้ง",
  image: "อ่านไฟล์รูปนี้ไม่ได้ — ลองบันทึกเป็น JPG แล้วเลือกใหม่",
  read: "อ่านไฟล์ไม่ได้",
  cancelled: "ยกเลิกแล้ว",
  upload_failed: "อัปโหลดไฟล์ไม่สำเร็จ — ไฟล์อาจใหญ่เกินไป หรืออินเทอร์เน็ตหลุดระหว่างส่ง",
  server: "หลังบ้านมีข้อผิดพลาด"
};
const msgOf = e => (MSG[e && e.code] || MSG.server) + (e && e.data && e.data.message && /invalid_content|server|github$/.test(e.code) ? ` (${e.data.message})` : "");

async function api(action, data) {
  if (!API) throw err("not_configured");
  let r;
  try { r = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({ action, token: S.token }, data || {})) }); }
  catch (e) { throw err("network"); }
  let d; try { d = await r.json(); } catch (e) { throw err("bad_response"); }
  if (!d || !d.ok) throw err((d && d.error) || "server", d);
  return d;
}
/* same as api(), but if the 6-hour session ran out it asks for the password and carries on */
async function call(action, data) {
  try { return await api(action, data); }
  catch (e) {
    if (e.code !== "auth") throw e;
    tokSet(""); S.token = "";
    await relogin();
    return await api(action, data);
  }
}

/* ---------------- styles ---------------- */
const STYLE = `
#adm{position:fixed;inset:0;z-index:5100;display:flex;flex-direction:column;background:#0a0e12;color:#e6edf2;font-size:15px;line-height:1.5;
  font-family:"IBM Plex Sans Thai","IBM Plex Sans","Noto Sans Thai",system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-text-size-adjust:100%;text-size-adjust:100%}
#adm *,#adm *::before,#adm *::after{box-sizing:border-box}
#adm button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
#adm .ad-top{display:flex;align-items:center;gap:8px;padding:9px 12px;padding-top:max(9px,env(safe-area-inset-top));background:#0d1318;border-bottom:1px solid #1b242c;min-height:58px}
#adm .ad-title{flex:1;min-width:0;margin:0;padding:0;line-height:1.3;color:#e6edf2;font-size:1.05em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#adm .ad-main{flex:1 1 auto;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
#adm .ad-in{max-width:780px;margin:0 auto;padding:14px 14px 40px}
#adm .ad-in.fw{animation:adFw .22s cubic-bezier(.23,1,.32,1) both}
#adm .ad-in.bk{animation:adBk .22s cubic-bezier(.23,1,.32,1) both}
@keyframes adFw{from{opacity:0;transform:translateX(18px)}}
@keyframes adBk{from{opacity:0;transform:translateX(-18px)}}
#adm .ad-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;padding:7px 13px;border-radius:10px;border:1px solid #27323c;background:#151c23;
  font-size:.92em;font-weight:600;white-space:nowrap;transition:transform .16s cubic-bezier(.23,1,.32,1),background-color .16s ease,border-color .16s ease,opacity .16s ease}
#adm .ad-btn:active{transform:scale(.97)}
#adm .ad-btn[disabled]{opacity:.45;pointer-events:none}
#adm .ad-btn.sm{min-height:32px;padding:4px 10px;font-size:.84em;border-radius:8px}
#adm .ad-btn.ic{min-width:40px;padding:6px}
#adm .ad-btn.pri{background:#22d3ee;border-color:#22d3ee;color:#04232b}
#adm .ad-btn.dng{background:#241315;border-color:#5c2228;color:#fca5a5}
#adm .ad-btn.ghost{background:transparent;border-color:transparent}
@media (hover:hover) and (pointer:fine){#adm .ad-btn:hover{border-color:#22d3ee66}#adm .ad-btn.pri:hover{background:#4fe0f3}#adm .ad-btn.dng:hover{border-color:#f87171}}
#adm :focus-visible{outline:2px solid #22d3ee;outline-offset:2px}
#adm .ad-main:focus{outline:none}
#adm .ad-sec{display:flex;align-items:center;gap:8px;margin:26px 0 10px;font-size:.78em;font-weight:700;letter-spacing:.06em;color:#22d3ee}
#adm .ad-sec::after{content:"";flex:1;height:1px;background:#1b242c}
#adm .ad-sec:first-child{margin-top:4px}
#adm .ad-f{margin:0 0 16px}
#adm .ad-lab{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:0 0 6px;font-size:.88em;font-weight:600;color:#b4c3ce}
#adm .ad-lab .req{color:#fca5a5;font-weight:700}
#adm .ad-hint{margin:5px 0 0;font-size:.8em;color:#7f909c;line-height:1.45}
#adm input[type=text],#adm input[type=email],#adm input[type=url],#adm input[type=password],#adm input[type=date],#adm input[type=datetime-local],#adm textarea,#adm select{
  width:100%;min-height:42px;padding:9px 11px;border-radius:10px;border:1px solid #27323c;background:#0f151b;color:#eef3f6;font:inherit;font-size:16px;line-height:1.45;
  transition:border-color .16s ease,background-color .16s ease}
#adm textarea{resize:vertical;min-height:72px}
#adm select{appearance:none;-webkit-appearance:none;background-image:linear-gradient(45deg,transparent 50%,#7f909c 50%),linear-gradient(135deg,#7f909c 50%,transparent 50%);
  background-position:calc(100% - 18px) 55%,calc(100% - 13px) 55%;background-size:5px 5px;background-repeat:no-repeat;padding-right:32px}
#adm input:focus,#adm textarea:focus,#adm select:focus{outline:none;border-color:#22d3ee;background:#111a21}
#adm input.miss,#adm textarea.miss{border-color:#f5c451;background:#1d1a10}
#adm .ad-bi{display:grid;gap:6px}
#adm .ad-lang{display:grid;grid-template-columns:30px minmax(0,1fr);gap:7px;align-items:start}
#adm .ad-lang>b{display:flex;align-items:center;justify-content:center;height:42px;border-radius:9px;background:#141b22;color:#7f909c;font-size:.7em;letter-spacing:.04em}
#adm .ad-lang.en>b{color:#22d3ee}
#adm .ad-tr{color:#22d3ee}
#adm .ad-check{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;background:#10161c;border:1px solid #1d2730;cursor:pointer}
#adm .ad-check input{width:20px;height:20px;margin:1px 0 0;accent-color:#22d3ee;flex:none}
#adm .ad-check span{font-size:.92em}
#adm .ad-check small{display:block;color:#7f909c;font-size:.86em}
#adm .ad-row{position:relative;padding:12px;border-radius:12px;background:#0e1419;border:1px solid #1c252d;margin:0 0 10px}
#adm .ad-row-h{display:flex;align-items:center;gap:6px;margin:0 0 10px}
#adm .ad-row-h b{flex:1;font-size:.82em;color:#7f909c}
#adm .ad-imgs{display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px}
#adm .ad-tile{position:relative;border-radius:10px;overflow:hidden;background:#141b22;aspect-ratio:1;border:1px solid #1d2730}
#adm .ad-tile img{width:100%;height:100%;object-fit:cover;display:block}
#adm .ad-tile.wide{aspect-ratio:16/10}
#adm .ad-tile .cap{position:absolute;left:6px;top:6px;padding:1px 7px;border-radius:999px;background:rgba(4,35,43,.85);color:#a5f3fc;font-size:.7em;font-weight:700}
#adm .ad-tile .new{position:absolute;right:6px;top:6px;padding:1px 7px;border-radius:999px;background:rgba(245,196,81,.9);color:#2b2108;font-size:.66em;font-weight:700}
#adm .ad-tile .ctl{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:space-between;gap:2px;padding:4px;background:linear-gradient(transparent,rgba(0,0,0,.75))}
#adm .ad-tile .ctl button{width:30px;height:30px;border-radius:8px;border:0;background:rgba(15,21,27,.85);display:flex;align-items:center;justify-content:center;font-size:.9em;
  transition:transform .16s cubic-bezier(.23,1,.32,1),background-color .16s ease}
#adm .ad-tile .ctl button:active{transform:scale(.92)}
#adm .ad-tile .ctl button.on{background:#f5c451;color:#2b2108}
#adm .ad-add{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
#adm .ad-file{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:#10161c;border:1px solid #1d2730;font-size:.9em;min-width:0}
#adm .ad-file span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#adm .ad-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px}
#adm .ad-card{display:flex;flex-direction:column;gap:4px;padding:14px;border-radius:14px;background:#10161c;border:1px solid #1c252d;text-align:left;min-height:96px;
  transition:transform .16s cubic-bezier(.23,1,.32,1),border-color .16s ease}
#adm .ad-card:active{transform:scale(.97)}
@media (hover:hover) and (pointer:fine){#adm .ad-card:hover{border-color:#22d3ee66}#adm .ad-item:hover{border-color:#22d3ee55}}
#adm .ad-card .i{font-size:1.5em;line-height:1}
#adm .ad-card b{font-size:.98em}
#adm .ad-card small{color:#7f909c;font-size:.8em}
#adm .ad-item{display:flex;align-items:center;gap:11px;width:100%;padding:8px;border-radius:12px;background:#10161c;border:1px solid #1c252d;margin:0 0 8px;text-align:left;
  transition:transform .16s cubic-bezier(.23,1,.32,1),border-color .16s ease}
#adm .ad-item:active{transform:scale(.985)}
#adm .ad-item .th{border:0;padding:0;color:inherit;width:58px;height:58px;flex:none;border-radius:9px;background:#141b22 center/cover;display:flex;align-items:center;justify-content:center;font-size:1.4em;overflow:hidden}
#adm .ad-item .th img{width:100%;height:100%;object-fit:cover}
#adm .ad-item .tx{flex:1;min-width:0}
#adm .ad-item .tx b{display:block;font-size:.94em;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#adm .ad-item .tx small{display:block;color:#7f909c;font-size:.78em;margin-top:2px}
#adm .ad-item .tx .tag{display:inline-block;margin-right:5px;padding:0 6px;border-radius:999px;background:#2b2513;color:#f5c451;font-size:.92em}
#adm .ad-ord{display:flex;flex-direction:column;gap:4px}
#adm .ad-ord button{width:34px;height:28px;border-radius:8px;border:1px solid #27323c;background:#151c23;font-size:.8em}
#adm .ad-ord button[disabled]{opacity:.3}
#adm .ad-chips{display:flex;gap:6px;overflow-x:auto;padding:2px 0 10px;scrollbar-width:none}
#adm .ad-chips button{flex:none;padding:5px 12px;border-radius:999px;border:1px solid #27323c;background:#121920;font-size:.84em}
#adm .ad-chips button.on{background:#22d3ee;border-color:#22d3ee;color:#04232b;font-weight:700}
#adm .ad-note{padding:10px 12px;border-radius:12px;background:rgba(34,211,238,.07);border:1px solid rgba(34,211,238,.22);color:#c9d6de;font-size:.86em;margin:0 0 14px;line-height:1.55}
#adm .ad-bad{padding:10px 12px;border-radius:12px;background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.45);color:#fecaca;font-size:.88em;margin:0 0 14px}
#adm .ad-bad ul{margin:4px 0 0;padding-left:18px}
#adm .ad-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:22px;padding-top:16px;border-top:1px solid #1b242c}
#adm .ad-acts .sp{flex:1}
#adm .ad-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 10px;padding:10px 14px;padding-bottom:max(10px,env(safe-area-inset-bottom));background:#0d1318;border-top:1px solid #1b242c;
  animation:adUp .24s cubic-bezier(.23,1,.32,1)}
#adm .ad-bar[hidden]{display:none}
#adm .ad-bar{padding-left:max(14px,calc((100% - 780px)/2 + 14px));padding-right:max(14px,calc((100% - 780px)/2 + 14px))}
#adm .ad-bar .t{flex:1 1 220px;min-width:0;font-size:.86em;color:#c9d6de;line-height:1.4}
#adm .ad-bar .t small{display:block;color:#8ea0ac;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:520px){#adm .ad-bar .t{flex-basis:100%}}
#adm .ad-bar .t b{color:#f5c451}
#adm .ad-bar.ok .t b{color:#86efac}
#adm .ad-bar.bad .t b{color:#fca5a5}
#adm .ad-prog{height:3px;border-radius:2px;background:#1b242c;margin-top:6px;overflow:hidden}
#adm .ad-prog i{display:block;height:100%;background:#22d3ee;transition:width .3s ease}
@keyframes adUp{from{transform:translateY(100%)}}
#adm .ad-toast{position:absolute;left:50%;bottom:calc(var(--barh,0px) + 16px);transform:translateX(-50%);max-width:min(92%,520px);padding:9px 14px;border-radius:12px;background:#1d2730;color:#eef3f6;
  font-size:.86em;box-shadow:0 10px 30px rgba(0,0,0,.45);pointer-events:none;opacity:0;transition:opacity .2s ease,transform .2s cubic-bezier(.23,1,.32,1);z-index:3}
#adm .ad-toast.on{opacity:1;transform:translateX(-50%) translateY(-4px)}
#adm .ad-modal{position:absolute;inset:0;z-index:4;display:flex;align-items:flex-end;justify-content:center;background:rgba(3,6,9,.6);animation:adFade .2s ease}
@keyframes adFade{from{opacity:0}}
#adm .ad-sheet{width:100%;max-width:560px;max-height:88%;overflow:auto;padding:18px 16px;padding-bottom:max(18px,env(safe-area-inset-bottom));border-radius:18px 18px 0 0;background:#121920;
  border:1px solid #222c35;animation:adSheet .26s cubic-bezier(.32,.72,0,1)}
@keyframes adSheet{from{transform:translateY(40px);opacity:0}}
@media (min-width:700px){#adm .ad-modal{align-items:center}#adm .ad-sheet{border-radius:18px}}
#adm .ad-sheet h3{margin:0 0 8px;font-size:1.05em}
#adm .ad-sheet p{margin:0 0 14px;color:#b4c3ce;font-size:.92em;white-space:pre-line}
#adm .ad-sheet .bt{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
#adm .ad-pick{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:6px;margin:0 0 14px}
#adm .ad-pick button{padding:0;border:2px solid transparent;border-radius:9px;overflow:hidden;aspect-ratio:1;background:#141b22}
#adm .ad-pick button img{width:100%;height:100%;object-fit:cover;display:block}
#adm .ad-login{max-width:360px;margin:12vh auto 0;display:grid;gap:12px;text-align:center}
#adm .ad-login .lk{width:64px;height:64px;margin:0 auto;border-radius:20px;display:flex;align-items:center;justify-content:center;font-size:1.8em;background:#111a21;border:1px solid #22d3ee44}
#adm .ad-login h2{margin:0;font-size:1.2em}
#adm .ad-login p{margin:0;color:#8ea0ac;font-size:.88em}
#adm .ad-err{min-height:1.3em;color:#fca5a5;font-size:.88em}
#adm .ad-load{display:flex;flex-direction:column;align-items:center;gap:12px;margin:18vh auto 0;color:#8ea0ac;text-align:center}
#adm .ad-spin{width:30px;height:30px;border-radius:50%;border:3px solid #1d2730;border-top-color:#22d3ee;animation:adSpin .8s linear infinite}
@keyframes adSpin{to{transform:rotate(360deg)}}
#adm .ad-stat{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;justify-content:space-between;padding:11px 13px;border-radius:12px;background:#10161c;border:1px solid #1c252d;margin:0 0 16px;font-size:.84em;color:#9fb0bd}
#adm .ad-yt{display:flex;gap:10px;align-items:center;margin-top:8px}
#adm .ad-yt img{width:120px;border-radius:8px;aspect-ratio:16/9;object-fit:cover;background:#141b22}
#adm .ad-dr{display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:end;margin-top:10px;padding:10px;border-radius:10px;background:#0e1419;border:1px dashed #26313b;font-size:.82em;color:#8ea0ac}
#adm .ad-dr .h{grid-column:1/-1}
#adm .ad-dr label{display:grid;gap:4px;min-width:0}
#adm .ad-dr small{color:#62737f}
#adm .ad-dr input{min-height:38px;padding:6px 9px;font-size:15px}
#adm .ad-dr button{grid-column:1/-1;justify-self:start}
#adm .ad-two{display:grid;gap:10px}
@media (min-width:640px){#adm .ad-two{grid-template-columns:1fr 1fr}}
#adm .ad-tile img[data-act=focus],#adm .ad-tile img[data-focus]{cursor:crosshair}
#adm .ad-tile .fp{position:absolute;right:6px;bottom:42px;width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(4,35,43,.85);color:#22d3ee;font-size:.8em;pointer-events:none}
#adm .ad-fp{max-width:640px}
#adm .fp-stage{display:flex;justify-content:center;margin:0 0 12px;border-radius:12px;background:#0a0e12;padding:8px}
#adm .fp-img{position:relative;display:inline-block;touch-action:none;cursor:crosshair;border-radius:8px;overflow:hidden;line-height:0}
#adm .fp-img img{display:block;max-width:100%;max-height:min(46vh,420px);width:auto;height:auto;user-select:none;-webkit-user-select:none;pointer-events:none}
#adm .fp-dot{position:absolute;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.55),inset 0 0 0 2px rgba(0,0,0,.35);pointer-events:none}
#adm .fp-dot::after{content:"";position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px 0 0 -3px;border-radius:50%;background:#22d3ee}
#adm .fp-prev{display:grid;grid-template-columns:2fr 1fr 1fr 1fr;gap:8px;align-items:end;margin:0 0 14px}
#adm .fp-prev figure{margin:0;display:grid;gap:4px;text-align:center;font-size:.74em;color:#8ea0ac}
#adm .fp-prev span{display:block;overflow:hidden;border-radius:8px;background:#141b22}
#adm .fp-prev span img{width:100%;height:100%;object-fit:cover;display:block}
#adm .fp-prev .r169{aspect-ratio:16/9}#adm .fp-prev .r11{aspect-ratio:1}#adm .fp-prev .r34{aspect-ratio:3/4}#adm .fp-prev .rc{aspect-ratio:1;border-radius:50%}
#adm .ad-pv{flex-direction:column;align-items:stretch;justify-content:flex-start;background:#05080b;animation:adFade .18s ease}
#adm .pv-top{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));background:#0d1318;border-bottom:1px solid #1b242c}
#adm .pv-seg{display:flex;padding:3px;border-radius:10px;background:#151c23;border:1px solid #27323c}
#adm .pv-seg button{border:0;background:transparent;padding:6px 12px;border-radius:7px;font-size:.86em;font-weight:600;color:#9fb0bd;transition:background-color .16s ease,color .16s ease}
#adm .pv-seg button.on{background:#22d3ee;color:#04232b}
#adm .pv-note{flex:1;min-width:120px;font-size:.82em;color:#8ea0ac}
#adm .pv-note b{color:#f5c451}
#adm .pv-pc{margin:0;padding:6px 12px;font-size:.78em;color:#8ea0ac;background:#0d1318}
#adm .pv-stage{flex:1;min-height:0;overflow:auto;display:flex;justify-content:center;align-items:flex-start;padding:10px}
#adm .pv-box{position:relative;overflow:hidden;border-radius:14px;box-shadow:0 0 0 1px #222c35,0 20px 50px rgba(0,0,0,.5);background:#111417;flex:none}
#adm .pv-box iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0;background:#111417}
@media (min-width:900px){#adm{font-size:16px}#adm .ad-in{padding-top:22px}}
@media (prefers-reduced-motion:reduce){#adm *{animation:none!important;transition:none!important}}
`;

/* ---------------- shell: open / close / navigation ---------------- */
function mount() {
  if (S.root) return;
  if (!$("#admCss")) { const st = document.createElement("style"); st.id = "admCss"; st.textContent = STYLE; document.head.appendChild(st); }
  const el = document.createElement("div");
  el.id = "adm"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "หลังบ้าน จัดการเนื้อหา");
  el.innerHTML = `<div class="ad-top"><button class="ad-btn ghost ic ad-bk" type="button" aria-label="กลับ" hidden>${IC.back}</button>
      <h1 class="ad-title"></h1><div class="ad-ta"></div><button class="ad-btn ghost ic ad-x" type="button" aria-label="ปิดหลังบ้าน">${IC.x}</button></div>
    <div class="ad-main" tabindex="-1"><div class="ad-in"></div></div>
    <div class="ad-bar" hidden></div>
    <div class="ad-toast" role="status" aria-live="polite"></div>`;
  /* the page behind has its own click / key / swipe handlers (tabs, lightbox, search…): keep our events to ourselves */
  ["click", "keydown", "keyup", "touchstart", "touchmove", "touchend", "pointerdown", "wheel"].forEach(t => el.addEventListener(t, e => e.stopPropagation(), { passive: true }));
  document.body.appendChild(el);
  S.root = el;
  document.body.style.overflow = "hidden";
  $(".ad-bk", el).onclick = () => history.back();
  $(".ad-x", el).onclick = () => close();
  document.addEventListener("keydown", onEsc, true);
  history.pushState({ adm: 1 }, "");
}
addEventListener("popstate", () => {
  if (!S.root) return;
  if (S.closing) { S.closing = false; finish(); return; }
  if (S.modal) { S.modal.cancel(); history.pushState({ adm: S.stack.length + 1 }, ""); return; }
  if (S.stack.length) { stepBack(); return; }
  if (dirty() || S.busy) { history.pushState({ adm: 1 }, ""); askClose(); return; }
  finish();
});
async function askClose() {
  if (S.busy) { toast("กำลังบันทึกอยู่ — รอให้เสร็จก่อนปิด"); return; }
  const ok = await ask("ปิดหลังบ้าน?", "มีการแก้ไขที่ยังไม่ได้บันทึกขึ้นเว็บ ถ้าปิดตอนนี้การแก้ไขจะหายไป", [["ปิดเลย", "dng"], ["อยู่ต่อ", "pri"]]);
  if (ok === 0) leave();
}
function close() {
  if (dirty() || S.busy) { askClose(); return; }
  leave();
}
function leave() {
  const n = S.stack.length + 1;
  if (history.state && history.state.adm) { S.closing = true; history.go(-n); setTimeout(() => { if (S.closing) { S.closing = false; finish(); } }, 600); }
  else finish();
}
function onEsc(e) {
  if (e.key !== "Escape" || !S.root) return;
  e.stopPropagation(); e.preventDefault();
  if (S.modal) { S.modal.cancel(); return; }
  if (S.stack.length) history.back(); else close();
}
function finish() {
  if (!S.root) return;
  document.removeEventListener("keydown", onEsc, true);
  S.root.remove(); S.root = null; S.stack = []; S.view = null; S.modal = null;
  document.body.style.overflow = "";
  if (S.pub && S.pub.state === "live") location.reload();
}

/* views: {title, html(), wire(el), dirty?(), acts?} */
function go(view) {
  if (S.view) { S.view.scroll = $(".ad-main", S.root).scrollTop; S.stack.push(S.view); }
  S.view = view; paint("fw");
  history.pushState({ adm: S.stack.length + 1 }, "");
}
function swap(view) { S.view = view; paint("fw"); }
async function stepBack() {
  const v = S.view;
  if (v && v.dirty && v.dirty()) {
    const a = await ask("ทิ้งการแก้ไขในหน้านี้?", "ยังไม่ได้กด \"เก็บ\" — ถ้ากลับตอนนี้ สิ่งที่แก้ในหน้านี้จะหายไป", [["ทิ้งการแก้ไข", "dng"], ["อยู่ต่อ", "pri"]]);
    if (a !== 0) { history.pushState({ adm: S.stack.length + 1 }, ""); return; }
  }
  S.view = S.stack.pop(); paint("bk", S.view.scroll);
}
/* leave an editor without the "discard?" question (after its changes were kept) */
function popView() { if (!S.stack.length) return; S.view.dirty = null; history.back(); }
function paint(dir, scroll) {
  const r = S.root; if (!r || !S.view) return;
  $(".ad-title", r).textContent = S.view.title;
  $(".ad-bk", r).hidden = !S.stack.length;
  $(".ad-ta", r).innerHTML = S.view.acts || "";
  const box = freshBox(dir);
  box.innerHTML = S.view.html();
  if (S.view.wire) S.view.wire(box);
  const m = $(".ad-main", r); m.scrollTop = scroll || 0;
  if (!S.modal && !r.contains(document.activeElement) || document.activeElement === document.body) m.focus({ preventScroll: true });
  bar();
}
function freshBox(dir) {
  const old = $(".ad-in", S.root), box = document.createElement("div");
  box.className = "ad-in" + (dir ? " " + dir : "");
  old.replaceWith(box); return box;
}
/* re-draw the current view in place (after adding/removing rows), keeping the scroll position */
function refresh() {
  const r = S.root; if (!r || !S.view) return;
  const m = $(".ad-main", r), y = m.scrollTop, box = freshBox("");
  box.innerHTML = S.view.html();
  if (S.view.wire) S.view.wire(box);
  m.scrollTop = y; bar();
}

/* ---------------- toast / modal ---------------- */
let toastT = 0;
function toast(t, ms) {
  const el = S.root && $(".ad-toast", S.root); if (!el) return;
  el.textContent = t; el.classList.add("on"); clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove("on"), ms || 2600);
}
/* ask(title, text, [[label, style], …]) → index of the button pressed, or -1 */
function ask(title, text, buttons, extraHTML) {
  return new Promise(res => {
    if (!S.root) return res(-1);
    const m = document.createElement("div"); m.className = "ad-modal";
    m.innerHTML = `<div class="ad-sheet" role="alertdialog" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}${extraHTML || ""}
      <div class="bt">${buttons.map(([l, s], i) => `<button class="ad-btn ${s || ""}" data-i="${i}" type="button">${esc(l)}</button>`).join("")}</div></div>`;
    const done = i => { if (S.modal !== ctl) return; S.modal = null; m.remove(); res(i); };
    const ctl = { cancel: () => done(-1), el: m };
    m.addEventListener("click", e => { const b = e.target.closest("[data-i]"); if (b) done(+b.dataset.i); else if (e.target === m) done(-1); });
    if (S.modal) S.modal.cancel();
    S.modal = ctl; S.root.appendChild(m);
    setTimeout(() => { const b = m.querySelector(".pri") || m.querySelector("button"); if (b) b.focus({ preventScroll: true }); }, 30);
  });
}

/* ---------------- icons ---------------- */
const sv = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  back: sv('<path d="M15 18l-6-6 6-6"/>'), x: sv('<path d="M18 6L6 18M6 6l12 12"/>'), up: "↑", dn: "↓", left: "‹", right: "›", del: "✕",
  tr: sv('<path d="M4 5h8M8 3v2M6 5c0 4 2.5 7 6 8M10 5c-.5 3-2.6 6.2-6 8"/><path d="M13 21l4-9 4 9M14.5 18h5"/>')
};

/* ---------------- login ---------------- */
function loginHTML(errText) {
  return `<form class="ad-login" autocomplete="on"><div class="lk">🔒</div><h2>หลังบ้าน · จัดการเนื้อหา</h2>
    <p>ใส่รหัสผ่านที่ตั้งไว้ใน Apps Script (ADMIN_PASSWORD)</p>
    <input type="text" name="username" value="tk-portfolio" autocomplete="username" hidden>
    <input type="password" name="password" autocomplete="current-password" placeholder="รหัสผ่าน" required>
    <div class="ad-err">${esc(errText || "")}</div>
    <button class="ad-btn pri" type="submit">เข้าสู่ระบบ</button></form>`;
}
function wireLogin(box, onOk) {
  const f = $("form", box), pw = $("input[type=password]", f), e = $(".ad-err", f), b = $("button[type=submit]", f);
  setTimeout(() => pw.focus(), 60);
  f.onsubmit = async ev => {
    ev.preventDefault();
    if (!pw.value) return;
    b.disabled = true; e.textContent = "กำลังตรวจรหัสผ่าน…";
    try {
      const d = await api("login", { password: pw.value });
      S.token = d.token; tokSet(d.token, d.hours);
      if (HOOK.setOwner) HOOK.setOwner();
      pw.value = ""; onOk();
    } catch (x) {
      e.textContent = msgOf(x) + (x.code === "wrong_password" && x.data && x.data.left != null && x.data.left <= 3 ? ` (เหลือ ${x.data.left} ครั้งก่อนถูกล็อก)` : "");
      b.disabled = false; pw.select();
    }
  };
}
function loginView(errText) {
  return { title: "เข้าสู่ระบบ", html: () => loginHTML(errText), wire: box => wireLogin(box, () => start()) };
}
/* session ran out in the middle of work: ask for the password on top, keep every edit */
function relogin() {
  return new Promise((res, rej) => {
    const m = document.createElement("div"); m.className = "ad-modal";
    m.innerHTML = `<div class="ad-sheet">${loginHTML("หมดเวลาเข้าสู่ระบบ (ครบ 6 ชั่วโมง) — ใส่รหัสผ่านอีกครั้ง การแก้ไขของคุณยังอยู่ครบ")}
      <div class="bt" style="margin-top:10px"><button class="ad-btn" type="button" data-c>ยกเลิก</button></div></div>`;
    const done = ok => { if (S.modal !== ctl) return; S.modal = null; m.remove(); ok ? res() : rej(err("cancelled")); };
    const ctl = { cancel: () => done(false), el: m };
    $("[data-c]", m).onclick = () => done(false);
    if (S.modal) S.modal.cancel();
    S.modal = ctl; S.root.appendChild(m);
    wireLogin(m, () => done(true));
  });
}

/* ---------------- start: load the latest content from GitHub ---------------- */
async function start() {
  swap({ title: "หลังบ้าน", html: () => `<div class="ad-load"><div class="ad-spin"></div><div>กำลังโหลดข้อมูลล่าสุดจาก GitHub…</div></div>` });
  try {
    const d = await call("load");
    S.content = d.content; S.orig = JSON.stringify(d.content); S.sha = d.contentSha; S.log = [];
    S.stack = []; swap(homeView());
  } catch (e) {
    if (e.code === "cancelled" || e.code === "auth") { swap(loginView("")); return; }
    swap({ title: "หลังบ้าน", html: () => `<div class="ad-load"><div>โหลดข้อมูลไม่สำเร็จ<br><small>${esc(msgOf(e))}</small></div><button class="ad-btn pri" type="button" data-retry>ลองใหม่</button></div>`,
      wire: box => { $("[data-retry]", box).onclick = start; } });
  }
}

/* ---------------- files: pick, shrink, keep until "บันทึกขึ้นเว็บ" ---------------- */
function pickFiles(accept, multiple) {
  return new Promise(res => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = accept; i.multiple = !!multiple; i.style.cssText = "position:fixed;left:-9999px;opacity:0";
    i.onchange = () => { const f = [...(i.files || [])]; i.remove(); res(f); };
    i.addEventListener("cancel", () => { i.remove(); res([]); });
    (S.root || document.body).appendChild(i); i.click();
  });
}
async function decode(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) {} }
  const url = URL.createObjectURL(file);
  try { const im = new Image(); im.src = url; await im.decode(); return im; }
  catch (e) { throw err("image"); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
}
function draw(src, max, q) {
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  if (!w || !h) return Promise.reject(err("image"));
  const s = Math.min(1, max / Math.max(w, h)), tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s));
  let cur = src, cw = w, ch = h;
  while (cw / 2 > tw) {              /* halve step by step: sharper than one big jump */
    const c = document.createElement("canvas"); c.width = Math.round(cw / 2); c.height = Math.round(ch / 2);
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(cur, 0, 0, c.width, c.height);
    cur = c; cw = c.width; ch = c.height;
  }
  const c = document.createElement("canvas"); c.width = tw; c.height = th;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, tw, th); x.imageSmoothingQuality = "high"; x.drawImage(cur, 0, 0, tw, th);
  return new Promise((res, rej) => c.toBlob(b => b ? res({ blob: b, w: tw, h: th }) : rej(err("image")), "image/jpeg", q));
}
/* a photo becomes two JPEGs: the full one (long side ≤ max px) and an 800 px copy for grids — location data in the photo is dropped */
async function addImage(file, dir, prefix, max) {
  const src = await decode(file);
  try {
    const full = await draw(src, max || 2000, .86), thumb = await draw(src, 800, .8);
    const path = `${dir}${prefix}-${ymd()}-${rnd()}.jpg`;
    S.pend.set(path, { blob: full.blob, url: URL.createObjectURL(full.blob) });
    if (/^images\/(photos|certs)\//.test(path)) S.pend.set(TH(path), { blob: thumb.blob, thumbOf: path });
    return { path, ar: +(full.w / full.h).toFixed(3) };
  } finally { if (src.close) src.close(); }
}
async function addImages(files, dir, prefix, max) {
  const out = [];
  for (let i = 0; i < files.length; i++) {
    if (files.length > 1) toast(`กำลังย่อรูป ${i + 1}/${files.length}…`, 60000);
    try { out.push(await addImage(files[i], dir, prefix, max)); }
    catch (e) { toast(`${files[i].name}: ${msgOf(e)}`, 4000); await sleep(800); }
  }
  if (files.length > 1) toast(`เพิ่มรูปแล้ว ${out.length} รูป`);
  return out;
}
function addFile(file, dir, prefix, ext) {
  if (file.size > MAX_MB * 1024 * 1024) { toast(`ไฟล์ใหญ่เกิน ${MAX_MB} MB (${(file.size / 1048576).toFixed(1)} MB)` + (ext === ".mp4" ? " — คลิปยาวแนะนำให้ลง YouTube แล้วใส่ลิงก์ในหมวดวิดีโอ" : ""), 5000); return null; }
  const base = slug(file.name.replace(/\.[^.]+$/, "")) || prefix;
  const path = `${dir}${base}-${rnd()}${ext}`;
  S.pend.set(path, { blob: file, url: URL.createObjectURL(file), name: file.name });
  return path;
}
/* first frame (≈1 s in) as the poster, and the length as m:ss */
function videoInfo(file) {
  return new Promise(res => {
    const v = document.createElement("video"), u = URL.createObjectURL(file); let done = false;
    const fin = x => { if (done) return; done = true; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(u); res(x); };
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
    v.onloadedmetadata = () => { try { v.currentTime = Math.min(1, (v.duration || 3) / 3); } catch (e) { fin({ dur: v.duration }); } };
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext("2d").drawImage(v, 0, 0);
        c.toBlob(b => fin({ dur: v.duration, poster: b }), "image/jpeg", .88);
      } catch (e) { fin({ dur: v.duration }); }
    };
    v.onerror = () => fin({});
    setTimeout(() => fin({ dur: v.duration }), 9000);
    v.src = u;
  });
}
const mmss = d => d > 0 ? `${Math.floor(d / 60)}:${pad(Math.round(d % 60))}` : "";
const prev = p => { const x = S.pend.get(p); return x && x.url ? x.url : BASE + (isImg(p) ? TH(p) : p); };
const focusOf = p => ((S.content && S.content.focus) || {})[p] || "";
const imgTag = (p, pos, act) => `<img src="${esc(prev(p))}" alt="" loading="lazy" decoding="async"${pos ? ` style="object-position:${esc(pos)}"` : ""}${act || ""} onerror="this.onerror=null;this.src='${esc(BASE + p)}'">`;
const fpBadge = pos => pos ? '<span class="fp" title="ตั้งจุดโฟกัสแล้ว">◎</span>' : "";

/* every file path the content points at */
function filesIn(c) {
  const out = new Set();
  (function walk(v) {
    if (typeof v === "string") { if (/^(images|models|videos|docs)\//.test(v)) out.add(v); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  })(c);
  return out;
}

/* ---------------- translation ---------------- */
/* every {th, en} pair whose Thai side is filled and English side is empty */
function missingEn(obj, base) {
  const out = [];
  (function walk(v, p) {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, p ? p + "." + i : String(i))); return; }
    if (!v || typeof v !== "object") return;
    if ("th" in v || "en" in v) {
      const thv = v.th, env = v.en;
      const has = x => Array.isArray(x) ? x.some(s => String(s).trim()) : String(x || "").trim();
      if (has(thv) && !has(env)) out.push(p);
      return;
    }
    for (const k in v) walk(v[k], p ? p + "." + k : k);
  })(obj, base || "");
  return out;
}
async function translatePaths(obj, paths) {
  const items = paths.map(p => ({ p, v: getP(obj, p).th }));
  const flat = [];
  items.forEach(it => (Array.isArray(it.v) ? it.v : [it.v]).forEach(t => flat.push(String(t))));
  const out = [];
  for (let i = 0; i < flat.length; i += 50) out.push(...(await call("translate", { texts: flat.slice(i, i + 50) })).texts);
  let k = 0;
  items.forEach(it => {
    const n = Array.isArray(it.v) ? it.v.length : 1, got = out.slice(k, k + n); k += n;
    getP(obj, it.p).en = Array.isArray(it.v) ? got.map(s => String(s).trim()) : String(got[0] || "").trim();
  });
}
/* put translated English back into the fields on screen */
function fillEn(box, obj, paths) {
  paths.forEach(p => {
    const el = $(`[data-b="${CSS.escape(p + ".en")}"]`, box); if (!el) return;
    const v = getP(obj, p + ".en"); el.value = Array.isArray(v) ? v.join("\n") : v;
    if (el.tagName === "TEXTAREA") grow(el);
    el.classList.add("miss"); el.addEventListener("input", () => el.classList.remove("miss"), { once: true });
  });
}

/* ---------------- form fields (HTML builders) ---------------- */
const lab = (t, req, right) => `<div class="ad-lab"><span>${t}${req ? ' <span class="req">*</span>' : ""}</span>${right || ""}</div>`;
const hint = h => h ? `<p class="ad-hint">${h}</p>` : "";
function val(o, path) { const v = getP(o, path); return v == null ? "" : v; }
function fText(o, path, label, opt) {
  opt = opt || {};
  return `<div class="ad-f">${lab(label, opt.req)}<input type="${opt.type || "text"}" data-b="${path}"${opt.t ? ` data-ty="${opt.t}"` : ""} value="${esc(opt.show ? opt.show(getP(o, path)) : val(o, path))}" placeholder="${esc(opt.ph || "")}"${opt.mode ? ` inputmode="${opt.mode}"` : ""} autocomplete="off">${hint(opt.hint)}</div>`;
}
function fArea(o, path, label, opt) {
  opt = opt || {};
  const v = getP(o, path);
  return `<div class="ad-f">${lab(label, opt.req)}<textarea data-b="${path}"${opt.t ? ` data-ty="${opt.t}"` : ""} rows="${opt.rows || 3}" placeholder="${esc(opt.ph || "")}">${esc(Array.isArray(v) ? v.join(opt.t === "tags" ? ", " : "\n") : v == null ? "" : v)}</textarea>${hint(opt.hint)}</div>`;
}
function fBi(o, path, label, opt) {
  opt = opt || {};
  let v = getP(o, path);
  if (v == null || typeof v !== "object") v = typeof v === "string" ? { th: v, en: v } : bi();
  const lines = opt.lines, rows = opt.rows || (opt.area ? 3 : 1);
  const show = x => Array.isArray(x) ? x.join("\n") : x == null ? "" : x;
  const inp = (lang) => (opt.area || lines)
    ? `<textarea data-b="${path}.${lang}"${lines ? ' data-ty="lines"' : ""} rows="${rows}" placeholder="${lang === "th" ? esc(opt.ph || "") : "English"}">${esc(show(v[lang]))}</textarea>`
    : `<input type="text" data-b="${path}.${lang}" value="${esc(show(v[lang]))}" placeholder="${lang === "th" ? esc(opt.ph || "") : "English"}" autocomplete="off">`;
  return `<div class="ad-f">${lab(label, opt.req, `<button type="button" class="ad-btn sm ghost ad-tr" data-act="tr" data-p="${path}">${IC.tr}แปล</button>`)}
    <div class="ad-bi"><div class="ad-lang"><b>TH</b>${inp("th")}</div><div class="ad-lang en"><b>EN</b>${inp("en")}</div></div>${hint(opt.hint)}</div>`;
}
function fSel(o, path, label, options, opt) {
  opt = opt || {};
  const v = String(val(o, path));
  return `<div class="ad-f">${lab(label, opt.req)}<select data-b="${path}"${opt.redraw ? " data-redraw" : ""}>${opt.empty ? `<option value="">${esc(opt.empty)}</option>` : ""}${options.map(([k, t]) => `<option value="${esc(k)}"${String(k) === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>${hint(opt.hint)}</div>`;
}
function fCheck(o, path, label, opt) {
  opt = opt || {};
  const on = opt.is ? opt.is(getP(o, path)) : !!getP(o, path);
  return `<div class="ad-f"><label class="ad-check"><input type="checkbox" data-b="${path}" data-ty="${opt.t || "bool"}"${on ? " checked" : ""}><span>${label}${opt.hint ? `<small>${opt.hint}</small>` : ""}</span></label></div>`;
}
function fPosted(o, path) {
  return `<div class="ad-f">${lab("วันเวลาที่โพสต์")}<input type="datetime-local" data-b="${path}" value="${esc(val(o, path))}">${hint("ใช้แสดง \"โพสต์เมื่อ…\" ใต้ชื่อโพสต์ · โพสต์ใหม่ใส่เวลาตอนนี้ให้อัตโนมัติ")}</div>`;
}
/* image list (several photos) */
function fImgs(o, path, label, opt) {
  opt = opt || {};
  const list = getP(o, path) || [];
  return `<div class="ad-f">${lab(label, opt.req)}
    ${list.length ? `<div class="ad-imgs">${list.map((p, i) => { const pos = (opt.pos && (getP(o, opt.pos) || [])[i]) || focusOf(p); return `<div class="ad-tile">${imgTag(p, pos, ` data-act="focus" data-src="${esc(p)}" data-p="${path}" data-i="${i}"${opt.pos ? ` data-pos="${opt.pos}"` : ""} role="button" tabindex="0" aria-label="ตั้งจุดโฟกัส"`)}${fpBadge(pos)}${opt.cover && i === 0 ? '<span class="cap">ปก</span>' : ""}${S.pend.has(p) ? '<span class="new">ใหม่</span>' : ""}
      <div class="ctl"><button type="button" data-act="imv" data-p="${path}" data-i="${i}" data-d="-1" aria-label="เลื่อนไปก่อน"${i ? "" : " disabled"}>${IC.left}</button>
      <button type="button" data-act="idel" data-p="${path}" data-i="${i}" aria-label="เอารูปนี้ออก">${IC.del}</button>
      <button type="button" data-act="imv" data-p="${path}" data-i="${i}" data-d="1" aria-label="เลื่อนไปหลัง"${i < list.length - 1 ? "" : " disabled"}>${IC.right}</button></div></div>`; }).join("")}</div><p class="ad-hint" style="margin:6px 0 0">แตะที่รูปเพื่อตั้งจุดโฟกัส (กันหัวคนโดนตัดตอนรูปถูกครอป)</p>` : `<p class="ad-hint" style="margin:0">ยังไม่มีรูป</p>`}
    <div class="ad-add"><button type="button" class="ad-btn sm" data-act="iadd" data-p="${path}" data-dir="${opt.dir || "images/photos/"}" data-pre="${opt.pre || "img"}" data-max="${opt.max || 2000}"${opt.pos ? ` data-pos="${opt.pos}"` : ""}>＋ อัปโหลดรูป</button>
    <button type="button" class="ad-btn sm" data-act="ipick" data-p="${path}"${opt.pos ? ` data-pos="${opt.pos}"` : ""}>เลือกจากรูปที่มีในเว็บ</button></div>${hint(opt.hint)}</div>`;
}
/* one image */
function fImg(o, path, label, opt) {
  opt = opt || {};
  const p = getP(o, path);
  return `<div class="ad-f">${lab(label, opt.req)}
    ${p ? `<div class="ad-imgs" style="grid-template-columns:repeat(auto-fill,minmax(${opt.wide ? 180 : 110}px,1fr))"><div class="ad-tile${opt.wide ? " wide" : ""}">${imgTag(p, focusOf(p), opt.nofocus ? "" : ` data-act="focus" data-src="${esc(p)}" role="button" tabindex="0" aria-label="ตั้งจุดโฟกัส"`)}${opt.nofocus ? "" : fpBadge(focusOf(p))}${S.pend.has(p) ? '<span class="new">ใหม่</span>' : ""}</div></div>` : `<p class="ad-hint" style="margin:0">ยังไม่มีรูป</p>`}
    <div class="ad-add"><button type="button" class="ad-btn sm" data-act="i1" data-p="${path}" data-dir="${opt.dir || "images/photos/"}" data-pre="${opt.pre || "img"}" data-max="${opt.max || 2000}">${p ? "เปลี่ยนรูป" : "＋ อัปโหลดรูป"}</button>
    <button type="button" class="ad-btn sm" data-act="i1pick" data-p="${path}">เลือกจากรูปที่มีในเว็บ</button>
    ${p && !opt.req ? `<button type="button" class="ad-btn sm dng" data-act="unset" data-p="${path}">เอารูปออก</button>` : ""}</div>${hint(opt.hint)}</div>`;
}
/* a file (.stl / .pdf) */
function fFile(o, path, label, opt) {
  const p = getP(o, path), pe = p && S.pend.get(p);
  return `<div class="ad-f">${lab(label, opt.req)}
    ${p ? `<div class="ad-file">📄<span>${esc(pe && pe.name ? pe.name : fname(p))}</span>${pe ? '<b style="color:#f5c451;font-size:.8em">ใหม่</b>' : `<a class="ad-btn sm" href="${esc(BASE + p)}" target="_blank" rel="noopener">เปิดดู</a>`}</div>` : ""}
    <div class="ad-add"><button type="button" class="ad-btn sm" data-act="file" data-p="${path}" data-dir="${opt.dir}" data-ext="${opt.ext}" data-pre="${opt.pre || "file"}">${p ? "เปลี่ยนไฟล์" : "＋ เลือกไฟล์ " + opt.ext}</button>
    ${p ? `<button type="button" class="ad-btn sm dng" data-act="unset" data-p="${path}">เอาไฟล์ออก</button>` : ""}</div>${hint(opt.hint)}</div>`;
}
/* a video file inside a post (.mp4) */
function fVideo(o, path, opt) {
  const v = getP(o, path);
  if (!v) return `<div class="ad-f"><div class="ad-add" style="margin:0"><button type="button" class="ad-btn sm" data-act="vadd" data-p="${path}" data-pre="${opt.pre}"${opt.label ? " data-label" : ""}>＋ เพิ่มวิดีโอ (.mp4 ไม่เกิน ${MAX_MB} MB)</button></div>
    ${hint("คลิปยาว/ไฟล์ใหญ่ แนะนำลง YouTube แล้วเพิ่มในหมวดวิดีโอแทน")}</div>`;
  const pe = S.pend.get(v.src);
  return `<div class="ad-row"><div class="ad-file" style="margin:0 0 12px">🎬<span>${esc(pe && pe.name ? pe.name : fname(v.src))}</span>${pe ? '<b style="color:#f5c451;font-size:.8em">ใหม่</b>' : ""}</div>
    ${fImg(o, path + ".poster", "รูปปกวิดีโอ", { req: true, dir: "images/photos/", pre: opt.pre + "-poster", wide: true, hint: "สร้างจากเฟรมในคลิปให้อัตโนมัติ เปลี่ยนเป็นรูปอื่นได้" })}
    ${opt.label ? fText(o, path + ".len", "ความยาวคลิป", { ph: "3:19" }) + fBi(o, path + ".label", "ข้อความบนปุ่มดูวิดีโอ", { ph: "ดูวิดีโอสรุปการแข่งขัน" }) : ""}
    <div class="ad-add"><button type="button" class="ad-btn sm" data-act="vadd" data-p="${path}" data-pre="${opt.pre}"${opt.label ? " data-label" : ""}>เปลี่ยนไฟล์วิดีโอ</button>
    <button type="button" class="ad-btn sm dng" data-act="unset" data-p="${path}">เอาวิดีโอออก</button></div></div>`;
}
/* the "story" rows of a post: [kind, {th, en}] */
const STORY = { what: "การแข่งขัน", role: "หน้าที่ของผม", how: "วิธีทำ", result: "ผลลัพธ์", learned: "สิ่งที่ได้เรียนรู้", problem: "ปัญหา", did: "สิ่งที่ทำ" };
function fStory(o, path, keys) {
  const list = getP(o, path) || [];
  return `<div class="ad-f">${list.map((row, i) => `<div class="ad-row"><div class="ad-row-h">
      <select data-b="${path}.${i}.0" style="flex:1;min-height:36px;padding:5px 30px 5px 10px">${Object.keys(STORY).map(k => `<option value="${k}"${k === row[0] ? " selected" : ""}>${STORY[k]}</option>`).join("")}</select>
      ${rowCtl(path, i, list.length)}</div>
      ${fBi(o, `${path}.${i}.1`, "", { area: true, rows: 3 })}</div>`).join("")}
    <div class="ad-add">${keys.filter(k => !list.some(r => r[0] === k)).map(k => `<button type="button" class="ad-btn sm" data-act="story" data-p="${path}" data-k="${k}">＋ ${STORY[k]}</button>`).join("")}</div>
    ${hint("แต่ละหัวข้อจะแสดงเป็นแถวในโพสต์ เรียงตามลำดับนี้ · หัวข้อ \"ผลลัพธ์\" จะโชว์บนการ์ดในมือถือด้วย")}</div>`;
}
const rowCtl = (path, i, n) => `<span class="ad-ord" style="flex-direction:row"><button type="button" data-act="rmv" data-p="${path}" data-i="${i}" data-d="-1" aria-label="ขึ้น"${i ? "" : " disabled"}>${IC.up}</button><button type="button" data-act="rmv" data-p="${path}" data-i="${i}" data-d="1" aria-label="ลง"${i < n - 1 ? "" : " disabled"}>${IC.dn}</button><button type="button" data-act="rdel" data-p="${path}" data-i="${i}" aria-label="ลบแถวนี้">${IC.del}</button></span>`;
/* generic repeatable rows */
function fRows(o, path, label, row, opt) {
  const list = getP(o, path) || [];
  return `${label ? `<div class="ad-lab" style="margin-top:4px"><span>${label}</span></div>` : ""}${list.map((it, i) => `<div class="ad-row"><div class="ad-row-h"><b>${esc(opt.name ? opt.name(it, i) : "#" + (i + 1))}</b>${rowCtl(path, i, list.length)}</div>${row(`${path}.${i}`, it, i)}</div>`).join("")}
    <div class="ad-add" style="margin:0 0 16px"><button type="button" class="ad-btn sm" data-act="radd" data-p="${path}">＋ ${opt.add}</button></div>`;
}
/* "16–19 พ.ย. 2569" / "Nov 16–19, 2026" from two calendar dates */
function dRange(a, b) {
  const p = s => { const [y, m, d] = s.split("-").map(Number); return { y, m: m - 1, d }; };
  let A = p(a), B = b ? p(b) : A;
  if (b && b < a) [A, B] = [B, A];
  const ty = y => y + 543;
  if (A.y === B.y && A.m === B.m && A.d === B.d) return bi(`${A.d} ${THM[A.m]} ${ty(A.y)}`, `${ENM[A.m]} ${A.d}, ${A.y}`);
  if (A.y === B.y && A.m === B.m) return bi(`${A.d}–${B.d} ${THM[A.m]} ${ty(A.y)}`, `${ENM[A.m]} ${A.d}–${B.d}, ${A.y}`);
  if (A.y === B.y) return bi(`${A.d} ${THM[A.m]}–${B.d} ${THM[B.m]} ${ty(A.y)}`, `${ENM[A.m]} ${A.d}–${ENM[B.m]} ${B.d}, ${A.y}`);
  return bi(`${A.d} ${THM[A.m]} ${ty(A.y)}–${B.d} ${THM[B.m]} ${ty(B.y)}`, `${ENM[A.m]} ${A.d}, ${A.y}–${ENM[B.m]} ${B.d}, ${B.y}`);
}
function fDateRange(o, path, label) {
  return fBi(o, path, label, { req: true, ph: "เช่น 16–19 พ.ย. 2569" }).replace(/<\/div>$/, "") +
    `<div class="ad-dr"><span class="h">หรือเลือกจากปฏิทิน แล้วกด "ใส่วันที่ให้" (ได้ทั้งไทยและอังกฤษ)</span>
     <label>วันแรก<input type="date" data-dr="s"></label><label>วันสุดท้าย <small>(แข่งวันเดียวไม่ต้องใส่)</small><input type="date" data-dr="e"></label>
     <button type="button" class="ad-btn sm" data-act="drange" data-p="${path}">ใส่วันที่ให้</button></div></div>`;
}

/* ---------------- one handler for every field and button inside an editor ---------------- */
function readVal(el) {
  const t = el.dataset.ty;
  if (t === "bool") return el.checked;
  if (t === "upz") return el.checked ? "z" : undefined;
  if (t === "lines") return el.value.split("\n").map(s => s.trim()).filter(Boolean);
  if (t === "tags") return el.value.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  if (t === "yt") return ytId(el.value) || el.value.trim();
  return el.value;
}
const ytId = s => { s = String(s || "").trim(); const m = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(s); return m ? m[1] : /^[\w-]{11}$/.test(s) ? s : ""; };
const grow = el => { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 460) + "px"; };
function bindForm(box, obj, after) {
  $$("textarea", box).forEach(grow);
  const onField = e => {
    if (e.target.tagName === "TEXTAREA") grow(e.target);
    const el = e.target.closest("[data-b]"); if (!el || !box.contains(el)) return;
    setP(obj, el.dataset.b, readVal(el));
    if (after) after(el);
    if (e.type === "change" && el.hasAttribute("data-redraw")) refresh();
  };
  box.addEventListener("input", onField);
  box.addEventListener("change", onField);
  box.addEventListener("keydown", e => { const f = e.target.closest("[data-act=focus]"); if (f && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); f.click(); } });
  box.addEventListener("click", async e => {
    const b = e.target.closest("[data-act]"); if (!b || !box.contains(b) || b.disabled) return;
    const a = b.dataset.act, path = b.dataset.p, i = +b.dataset.i;
    try {
      if (a === "tr") {
        const v = getP(obj, path), has = x => Array.isArray(x) ? x.length : String(x || "").trim();
        if (!v || !has(v.th)) { toast("พิมพ์ภาษาไทยก่อน แล้วค่อยกดแปล"); return; }
        b.disabled = true; toast("กำลังแปล…", 20000);
        try { await translatePaths(obj, [path]); fillEn(box, obj, [path]); toast("แปลแล้ว — ตรวจ/แก้คำได้เลย"); }
        finally { b.disabled = false; }
      } else if (a === "imv" || a === "rmv") {
        const list = getP(obj, path), j = i + +b.dataset.d; if (!list || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        const pos = b.closest(".ad-f") && $("[data-pos]", b.closest(".ad-f"));
        if (a === "imv" && pos) { const pl = getP(obj, pos.dataset.pos); if (Array.isArray(pl)) { while (pl.length <= Math.max(i, j)) pl.push(null); [pl[i], pl[j]] = [pl[j], pl[i]]; } }
        refresh();
      } else if (a === "idel" || a === "rdel") {
        const list = getP(obj, path);
        if (a === "rdel") { const ok = await ask("ลบแถวนี้?", "", [["ลบ", "dng"], ["ยกเลิก", ""]]); if (ok !== 0) return; }
        list.splice(i, 1);
        const pos = b.closest(".ad-f") && $("[data-pos]", b.closest(".ad-f"));
        if (a === "idel" && pos) { const pl = getP(obj, pos.dataset.pos); if (Array.isArray(pl)) pl.splice(i, 1); }
        refresh();
      } else if (a === "iadd") {
        const files = await pickFiles("image/*", true); if (!files.length) return;
        const got = await addImages(files, b.dataset.dir, b.dataset.pre, +b.dataset.max);
        if (!getP(obj, path)) setP(obj, path, []);
        getP(obj, path).push(...got.map(g => g.path));
        if (b.dataset.pos) { const pl = getP(obj, b.dataset.pos); if (Array.isArray(pl)) { while (pl.length < getP(obj, path).length) pl.push(null); } }
        refresh();
      } else if (a === "ipick" || a === "i1pick") {
        const p = await pickExisting(obj); if (!p) return;
        if (a === "i1pick") setP(obj, path, p);
        else { if (!getP(obj, path)) setP(obj, path, []); getP(obj, path).push(p); if (b.dataset.pos) { const pl = getP(obj, b.dataset.pos); if (Array.isArray(pl)) while (pl.length < getP(obj, path).length) pl.push(null); } }
        refresh();
      } else if (a === "i1") {
        const [f] = await pickFiles("image/*", false); if (!f) return;
        toast("กำลังย่อรูป…", 20000);
        const g = await addImage(f, b.dataset.dir, b.dataset.pre, +b.dataset.max);
        setP(obj, path, g.path); toast("เพิ่มรูปแล้ว"); refresh();
      } else if (a === "focus") {
        const src = b.dataset.src, pl = b.dataset.pos && getP(obj, b.dataset.pos);
        const cur = (Array.isArray(pl) && pl[i]) || focusOf(src);
        const v = await pickFocus(src, cur); if (v === null) return;
        setFocus(src, v, obj); refresh();
      } else if (a === "unset") {
        setP(obj, path, undefined); refresh();
      } else if (a === "file") {
        const ext = b.dataset.ext, [f] = await pickFiles(ext === ".stl" ? "" : ext === ".pdf" ? "application/pdf,.pdf" : ext, false); if (!f) return;
        if (!new RegExp("\\" + ext + "$", "i").test(f.name)) { toast(`เลือกไฟล์ ${ext} เท่านั้น`); return; }
        const p = addFile(f, b.dataset.dir, b.dataset.pre, ext); if (!p) return;
        setP(obj, path, p); refresh();
      } else if (a === "vadd") {
        const [f] = await pickFiles("video/mp4,.mp4", false); if (!f) return;
        if (!/\.mp4$/i.test(f.name) && f.type !== "video/mp4") { toast("เลือกไฟล์ .mp4 เท่านั้น"); return; }
        const src = addFile(f, "videos/", b.dataset.pre, ".mp4"); if (!src) return;
        toast("กำลังสร้างรูปปกจากคลิป…", 20000);
        const info = await videoInfo(f), old = getP(obj, path) || {};
        const v = { src, poster: old.poster || "" };
        if (info.poster) { try { v.poster = (await addImage(info.poster, "images/photos/", b.dataset.pre + "-poster", 1600)).path; } catch (x) {} }
        if (b.hasAttribute("data-label")) { v.len = mmss(info.dur) || old.len || ""; v.label = old.label || bi("ดูวิดีโอ", "Watch the video"); }
        setP(obj, path, v);
        toast(info.poster ? "เพิ่มวิดีโอแล้ว" : "เพิ่มวิดีโอแล้ว — สร้างรูปปกเองไม่ได้ อัปโหลดรูปปกด้วยนะ", 4000); refresh();
      } else if (a === "story") {
        if (!getP(obj, path)) setP(obj, path, []);
        getP(obj, path).push([b.dataset.k, bi()]); refresh();
      } else if (a === "radd") {
        if (!getP(obj, path)) setP(obj, path, []);
        getP(obj, path).push(NEWROW[path] ? NEWROW[path]() : bi()); refresh();
      } else if (a === "drange") {
        const s = $("[data-dr=s]", b.parentNode).value, en = $("[data-dr=e]", b.parentNode).value;
        if (!s) { toast("เลือกวันเริ่มก่อน"); return; }
        const r = dRange(s, en); setP(obj, path, r);
        $(`[data-b="${CSS.escape(path + ".th")}"]`, box).value = r.th; $(`[data-b="${CSS.escape(path + ".en")}"]`, box).value = r.en;
        toast("ใส่วันที่ทั้งไทยและอังกฤษแล้ว");
      }
    } catch (x) { if (x.code !== "cancelled") toast(msgOf(x), 4000); }
  });
}
const NEWROW = {};

/* where the important part of a photo is (e.g. a face): stored once per photo in content.focus and used by every crop on the site */
function setFocus(src, v, draft) {
  const c = S.content; c.focus = c.focus || {};
  if (v) c.focus[src] = v; else delete c.focus[src];
  if (!Object.keys(c.focus).length) delete c.focus;
  /* older posts kept a per-post crop (picPos); the new focus point replaces it for this photo */
  const clear = r => { if (!r || !Array.isArray(r.picPos) || !Array.isArray(r.pics)) return; r.pics.forEach((p, i) => { if (p === src) r.picPos[i] = null; }); if (!r.picPos.some(Boolean)) delete r.picPos; };
  c.robots.forEach(clear); if (draft) clear(draft);
  note("ตั้งจุดโฟกัสรูป");
}
const parsePos = v => { const m = /(-?\d+(?:\.\d+)?)%\s+(-?\d+(?:\.\d+)?)%/.exec(v || ""); return m ? [+m[1], +m[2]] : [50, 50]; };
/* → "x% y%" · "" (back to the middle) · null (cancelled) */
function pickFocus(src, cur) {
  return new Promise(res => {
    let [x, y] = parsePos(cur);
    const full = S.pend.has(src) ? S.pend.get(src).url : BASE + src;
    const shapes = [["r169", "การ์ดกว้าง"], ["r11", "สี่เหลี่ยม"], ["r34", "แนวตั้ง"], ["rc", "วงกลม"]];
    const m = document.createElement("div"); m.className = "ad-modal";
    m.innerHTML = `<div class="ad-sheet ad-fp" role="dialog" aria-label="ตั้งจุดโฟกัสของรูป"><h3>จุดโฟกัสของรูป</h3>
      <p>แตะหรือลากบนรูปไปที่ส่วนสำคัญ เช่น หน้าคน — ทุกที่ที่รูปนี้ถูกครอปบนเว็บจะยึดจุดนี้ไว้</p>
      <div class="fp-stage"><div class="fp-img" tabindex="0" aria-label="จุดโฟกัส ใช้ปุ่มลูกศรเลื่อนได้"><img src="${esc(full)}" alt="" draggable="false"><i class="fp-dot"></i></div></div>
      <div class="fp-prev">${shapes.map(([k, t]) => `<figure><span class="${k}"><img src="${esc(full)}" alt=""></span><figcaption>${t}</figcaption></figure>`).join("")}</div>
      <div class="bt"><button type="button" class="ad-btn" data-r>กลับไปตรงกลาง</button><span style="flex:1"></span><button type="button" class="ad-btn" data-c>ยกเลิก</button><button type="button" class="ad-btn pri" data-ok>ใช้จุดนี้</button></div></div>`;
    const stage = $(".fp-img", m), im = $(".fp-img img", m), dot = $(".fp-dot", m), pv = $$(".fp-prev img", m);
    const draw = () => { const v = `${Math.round(x)}% ${Math.round(y)}%`; dot.style.left = x + "%"; dot.style.top = y + "%"; pv.forEach(i => i.style.objectPosition = v); };
    const at = e => { const r = im.getBoundingClientRect(); x = Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100)); y = Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100)); draw(); };
    let drag = false;
    stage.addEventListener("pointerdown", e => { drag = true; stage.setPointerCapture(e.pointerId); at(e); e.preventDefault(); });
    stage.addEventListener("pointermove", e => { if (drag) at(e); });
    const up = () => { drag = false; };
    stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
    stage.addEventListener("keydown", e => {
      const k = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[e.key]; if (!k) return;
      e.preventDefault(); x = Math.min(100, Math.max(0, x + k[0])); y = Math.min(100, Math.max(0, y + k[1])); draw();
    });
    const done = v => { if (S.modal !== ctl) return; S.modal = null; m.remove(); res(v); };
    const ctl = { cancel: () => done(null), el: m };
    $("[data-c]", m).onclick = () => done(null);
    $("[data-r]", m).onclick = () => done("");
    $("[data-ok]", m).onclick = () => done(Math.round(x) === 50 && Math.round(y) === 50 ? "" : `${Math.round(x)}% ${Math.round(y)}%`);
    m.addEventListener("click", e => { if (e.target === m) done(null); });
    if (S.modal) S.modal.cancel();
    S.modal = ctl; S.root.appendChild(m); draw();
    setTimeout(() => stage.focus({ preventScroll: true }), 40);
  });
}

/* ---------------- preview: the real site, with the edits that are not saved yet ---------------- */
const PV = { mob: [390, 844, "มือถือ"], tab: [820, 1180, "แท็บเล็ต"], pc: [1366, 820, "คอม"] };
function previewContent() {
  const c = clone(S.content);
  if (S.view && S.view.previewApply) S.view.previewApply(c);
  const map = p => { const x = typeof p === "string" && S.pend.get(p); return x && x.url ? x.url : p; };
  const walk = v => typeof v === "string" ? map(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
  const out = walk(c);
  if (c.focus) { out.focus = {}; for (const k in c.focus) out.focus[map(k)] = c.focus[k]; }
  return out;
}
function openPreview(tab) {
  S.pvData = previewContent();
  let dev = innerWidth >= 1100 ? "pc" : innerWidth >= 700 ? "tab" : "mob";
  const m = document.createElement("div"); m.className = "ad-modal ad-pv";
  m.innerHTML = `<div class="pv-top"><div class="pv-seg" role="group" aria-label="ขนาดจอ">${Object.entries(PV).map(([k, v]) => `<button type="button" data-dev="${k}">${v[2]}</button>`).join("")}</div>
      <span class="pv-note">ตัวอย่าง · <b>ยังไม่ขึ้นเว็บ</b></span><button type="button" class="ad-btn sm" data-close>${IC.x}ปิด</button></div>
    <p class="pv-pc" hidden>หน้าแรกแบบเลื่อนแล้วมีแอนิเมชันของคอม จะเห็นครบเมื่อเปิดดูจากคอม</p>
    <div class="pv-stage"><div class="pv-box"><iframe title="ตัวอย่างหน้าเว็บ"></iframe></div></div>`;
  let ifr = $("iframe", m); const stage = $(".pv-stage", m), box = $(".pv-box", m);
  const fit = () => {
    const [w] = PV[dev], sc = Math.min(1, (stage.clientWidth - 20) / w), h = Math.max(480, (stage.clientHeight - 20) / sc);
    Object.assign(ifr.style, { width: w + "px", height: h + "px", transform: `scale(${sc})` });
    Object.assign(box.style, { width: Math.round(w * sc) + "px", height: Math.round(h * sc) + "px" });
  };
  const load = () => {
    $$("[data-dev]", m).forEach(b => b.classList.toggle("on", b.dataset.dev === dev));
    $(".pv-pc", m).hidden = !(dev === "pc" && !matchMedia("(hover:hover) and (pointer:fine)").matches);
    /* a brand-new frame each time: re-pointing an old one would add a step to the browser's Back history */
    const f = document.createElement("iframe"); f.title = "ตัวอย่างหน้าเว็บ";
    ifr.replaceWith(f); ifr = f;
    fit(); f.src = BASE + "index.html?preview=1&t=" + Date.now() + "#" + (tab || "home");
  };
  const done = () => { if (S.modal !== ctl) return; S.modal = null; removeEventListener("resize", fit); m.remove(); S.pvData = null; };
  const ctl = { cancel: done, el: m };
  m.addEventListener("click", e => { const d = e.target.closest("[data-dev]"); if (d) { dev = d.dataset.dev; load(); } else if (e.target.closest("[data-close]")) done(); });
  if (S.modal) S.modal.cancel();
  S.modal = ctl; S.root.appendChild(m); addEventListener("resize", fit); load();
}

/* choose a picture that is already on the site (or added in this session) */
function pickExisting(obj) {
  const all = new Set([...filesIn(S.content), ...filesIn(obj || {}), ...[...S.pend.keys()].filter(p => !S.pend.get(p).thumbOf)]);
  const list = [...all].filter(isImg).filter(p => !/^images\/thumbs\//.test(p));
  return new Promise(res => {
    const m = document.createElement("div"); m.className = "ad-modal";
    m.innerHTML = `<div class="ad-sheet" style="max-width:720px"><h3>เลือกรูปที่มีในเว็บ</h3><p>${list.length} รูป · แตะเพื่อเลือก</p>
      <div class="ad-pick">${list.map(p => `<button type="button" data-v="${esc(p)}" aria-label="${esc(fname(p))}">${imgTag(p)}</button>`).join("")}</div>
      <div class="bt"><button type="button" class="ad-btn" data-c>ยกเลิก</button></div></div>`;
    const done = v => { if (S.modal !== ctl) return; S.modal = null; m.remove(); res(v); };
    const ctl = { cancel: () => done(null), el: m };
    m.addEventListener("click", e => { const b = e.target.closest("[data-v]"); if (b) done(b.dataset.v); else if (e.target.closest("[data-c]") || e.target === m) done(null); });
    if (S.modal) S.modal.cancel();
    S.modal = ctl; S.root.appendChild(m);
  });
}

const TAB = { robots: "robots", projects: "projects", designs: "design", certs: "certs", videos: "videos", photos: "photos", me: "about", home: "home" };
const errBox = errs => errs.length ? `<div class="ad-bad" data-errs><b>ยังขาดข้อมูล</b><ul>${errs.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";

/* ---------------- the sections ---------------- */
const MEDAL = [["gold", "🏆 ทอง — ชนะเลิศ / ได้รางวัล"], ["cyan", "🌏 ฟ้า — ร่วมแข่ง / เวทีต่างประเทศ"]];
const CERT_T = [["champ", "🏆 ชนะเลิศ"], ["award", "🥇 รางวัล / เหรียญ"], ["join", "🤝 เข้าร่วม"], ["course", "📚 คอร์สเรียน"]];
const KIND = [["gold", "🏆 ชนะเลิศ"], ["royal", "👑 ถ้วยพระราชทาน"], ["medal", "🥇 เหรียญรางวัล"], ["intl", "🌏 ระดับนานาชาติ"], ["next", "🚩 รายการถัดไป"]];
const robotOpts = () => S.content.robots.map(r => [r.id, thOf(r.title)]);
const projOpts = () => S.content.projects.map(p => [p.id, thOf(p.title)]);

const SEC = {
  robots: {
    name: "การแข่งขัน", noun: "โพสต์การแข่งขัน", icon: "🏆", min: 1,
    thumb: r => (r.pics || [])[0], sub: r => thOf(r.date) ? "แข่ง " + thOf(r.date) : "ยังไม่ใส่วันแข่ง",
    tags: r => [S.content.featured && S.content.featured.post === r.id ? "โพสต์เด่น" : "", S.content.journey.some(j => j.post === r.id) ? "ไทม์ไลน์" : ""].filter(Boolean),
    make: () => ({ id: "comp-" + ymd() + "-" + rnd(), posted: nowLocal(), date: bi(), medal: "gold", title: bi(), text: bi(), story: [["what", bi()], ["role", bi()], ["result", bi()], ["learned", bi()]], pics: [] }),
    form: d => `<div class="ad-sec">ข้อมูลหลัก</div>
      ${fBi(d, "title", "ชื่อโพสต์ / ผลงาน", { req: true, area: true, rows: 2, ph: "เช่น ชนะเลิศ … รายการ …" })}
      ${fDateRange(d, "date", "วันแข่ง")}
      <div class="ad-two">${fSel(d, "medal", "สีป้ายรางวัล", MEDAL)}${fPosted(d, "posted")}</div>
      <div class="ad-sec">รูป</div>
      ${fImgs(d, "pics", "รูปในโพสต์", { req: true, cover: true, pre: "comp", pos: "picPos", hint: "รูปแรกเป็นรูปปก · หน้าคอมแสดง 4 รูปแรก · มือถือเลื่อนดูได้ทุกรูป" })}
      ${fImgs(d, "results", "ใบประกาศผลอย่างเป็นทางการ (ถ้ามี)", { pre: "result", max: 2400, hint: "แสดงทั้งใบ ไม่ครอป — ใช้ภาพถ่ายใบประกาศผล" })}
      <div class="ad-sec">เรื่องเล่าในโพสต์</div>
      ${fStory(d, "story", ["what", "role", "how", "result", "learned"])}
      ${fBi(d, "text", "สรุปสั้น ๆ", { area: true, rows: 2, hint: "ใช้แทนเรื่องเล่าเมื่อลบทุกหัวข้อด้านบนออก" })}
      <div class="ad-sec">วิดีโอในโพสต์ (ถ้ามี)</div>
      ${fVideo(d, "video", { pre: "comp-video", label: true })}`,
    check: d => [!thOf(d.title).trim() && "ใส่ชื่อโพสต์ (ภาษาไทย)", !thOf(d.date).trim() && "ใส่วันแข่ง", !(d.pics || []).length && "ใส่รูปอย่างน้อย 1 รูป",
      d.video && !d.video.poster && "ใส่รูปปกวิดีโอ"],
    fix: d => { d.story = (d.story || []).filter(r => thOf(r[1]).trim()); if (d.picPos && !d.picPos.some(Boolean)) delete d.picPos; if (d.picPos) d.picPos = d.pics.map((_, i) => d.picPos[i] || null); if (d.results && !d.results.length) delete d.results; if (!d.story || !d.story.length) delete d.story; }
  },
  projects: {
    name: "โครงงาน", noun: "โครงงาน", icon: "🛠", min: 1,
    thumb: p => p.img || (p.more || [])[0] || (p.video && p.video.poster), sub: p => [fmtShort(p.posted), thOf(p.badge)].filter(Boolean).join(" · "),
    make: () => ({ id: "proj-" + ymd() + "-" + rnd(), posted: nowLocal(), img: "", title: bi(), badge: bi(), text: bi(), tags: [] }),
    form: d => `<div class="ad-sec">ข้อมูลหลัก</div>
      ${fBi(d, "title", "ชื่อโครงงาน", { req: true })}
      ${fBi(d, "badge", "ป้ายรางวัล / เวทีที่ส่ง (ถ้ามี)", { area: true, rows: 2 })}
      ${fBi(d, "text", "คำอธิบายสั้น", { req: true, area: true, rows: 3 })}
      ${fPosted(d, "posted")}
      <div class="ad-sec">รูป วิดีโอ และไฟล์</div>
      ${fImg(d, "img", "รูปหลัก", { pre: "proj", wide: true })}
      ${fImgs(d, "more", "รูปเพิ่มเติม", { pre: "proj" })}
      ${fVideo(d, "video", { pre: "proj-video" })}
      ${fFile(d, "pdf", "รายงานฉบับเต็ม (PDF)", { dir: "docs/", ext: ".pdf", pre: "report" })}
      <div class="ad-sec">รายละเอียด</div>
      ${fStory(d, "story", ["problem", "role", "did", "result", "learned"])}
      ${fBi(d, "list", "ฟีเจอร์ / จุดเด่น", { lines: true, rows: 4, hint: "บรรทัดละ 1 ข้อ" })}
      ${fBi(d, "team", "ทีมงาน (ถ้าทำเป็นทีม)", { area: true, rows: 2 })}
      ${fBi(d, "result", "ผลลัพธ์ / รางวัล", { area: true, rows: 2, hint: "แสดงเมื่อไม่มีเรื่องเล่า" })}
      ${fArea(d, "tags", "แท็ก", { t: "tags", rows: 1, ph: "Arduino, Python, IoT", hint: "คั่นด้วยเครื่องหมายจุลภาค ( , )" })}
      ${d.layout === "smart" ? "" : fCheck(d, "featured", "แสดงเป็นการ์ดกว้างเต็มแถว", { hint: "ถ้ามีวิดีโอ จะวางวิดีโอไว้ซ้าย เนื้อหาไว้ขวา (หน้าคอม)" })}`,
    check: d => [!thOf(d.title).trim() && "ใส่ชื่อโครงงาน (ภาษาไทย)", !thOf(d.text).trim() && "ใส่คำอธิบายสั้น", d.video && !d.video.poster && "ใส่รูปปกวิดีโอ",
      d.layout === "smart" && !(d.story && d.story.length) && !(d.list && d.list.th && d.list.th.length) && "โครงงานนี้ต้องมีเรื่องเล่าหรือฟีเจอร์อย่างน้อย 1 อย่าง"],
    fix: d => {
      d.tags = d.tags || []; d.img = d.img || ""; d.story = (d.story || []).filter(r => thOf(r[1]).trim());
      ["badge", "team", "result"].forEach(k => { if (d[k] && !thOf(d[k]).trim()) delete d[k]; });
      if (d.list && !(d.list.th || []).length) delete d.list;
      if (!d.story || !d.story.length) delete d.story;
      if (d.more && !d.more.length) delete d.more;
      if (!d.featured) delete d.featured;
      if (!d.pdf) delete d.pdf;
    }
  },
  designs: {
    name: "โมเดล 3D", noun: "โมเดล 3D", icon: "📐", min: 1,
    thumb: d => d.src || "", sub: d => [fmtShort(d.posted), d.stl ? "ไฟล์ 3D" : d.src ? "รูป" : ""].filter(Boolean).join(" · "),
    make: () => ({ id: "3d-" + ymd() + "-" + rnd(), posted: nowLocal(), art: "", title: bi(), text: bi(), src: "", stl: "" }),
    form: d => `${fBi(d, "title", "ชื่อชิ้นงาน", { req: true })}
      ${fBi(d, "text", "คำอธิบาย", { area: true, rows: 3 })}
      ${fPosted(d, "posted")}
      <div class="ad-sec">ไฟล์</div>
      ${fFile(d, "stl", "ไฟล์โมเดล 3D (.stl)", { dir: "models/", ext: ".stl", pre: "model", hint: "เว็บแสดงเป็นโมเดลหมุนได้ · ไฟล์ไม่เกิน " + MAX_MB + " MB" })}
      ${fCheck(d, "up", "โมเดลนี้ตั้งแกน Z ขึ้นด้านบน", { t: "upz", is: v => v === "z", hint: "ติ๊กเมื่อโมเดลแสดงนอนผิดด้าน (ไฟล์จาก SketchUp/Onshape บางไฟล์)" })}
      ${fImg(d, "src", "รูปแทนโมเดล (ใช้เมื่อไม่มีไฟล์ .stl)", { pre: "3d" })}`,
    check: d => [!thOf(d.title).trim() && "ใส่ชื่อชิ้นงาน (ภาษาไทย)", !d.stl && !d.src && "ใส่ไฟล์ .stl หรือรูปอย่างใดอย่างหนึ่ง"],
    fix: d => { d.src = d.src || ""; d.stl = d.stl || ""; if (d.up !== "z") delete d.up; }
  },
  certs: {
    name: "เกียรติบัตร", noun: "เกียรติบัตร", icon: "📜",
    thumb: c => c.src, sub: c => `${(CERT_T.find(x => x[0] === c.type) || [, ""])[1]} · พ.ศ. ${c.year || "-"}`,
    filter: CERT_T,
    make: () => ({ id: "cert-" + ymd() + "-" + rnd(), type: "award", src: "", title: bi(), year: String(new Date().getFullYear() + 543) }),
    form: d => `${fImg(d, "src", "รูปเกียรติบัตร", { req: true, dir: "images/certs/", pre: "cert", max: 2200, hint: "ถ่ายให้ตรง เห็นตัวหนังสือชัด — เว็บย่อขนาดให้เอง" })}
      ${fBi(d, "title", "ชื่อรางวัล / เกียรติบัตร", { req: true, area: true, rows: 2 })}
      <div class="ad-two">${fSel(d, "type", "ประเภท", CERT_T)}${fText(d, "year", "ปี (พ.ศ.)", { req: true, mode: "numeric", ph: "2569" })}</div>`,
    check: d => [!d.src && "ใส่รูปเกียรติบัตร", !thOf(d.title).trim() && "ใส่ชื่อรางวัล (ภาษาไทย)", !String(d.year || "").trim() && "ใส่ปี พ.ศ."]
  },
  videos: {
    name: "วิดีโอ", noun: "วิดีโอ", icon: "▶",
    thumb: v => v.yt ? "yt:" + v.yt : "", sub: v => fmtShort(v.posted) || "ยังไม่ระบุเวลาโพสต์",
    make: () => ({ id: "yt-new-" + rnd(), posted: nowLocal(), title: bi(), yt: "" }),
    form: d => `${fText(d, "yt", "ลิงก์ YouTube", { req: true, t: "yt", type: "url", ph: "https://youtu.be/…", show: v => v ? "https://youtu.be/" + v : "", hint: "วางลิงก์จากปุ่มแชร์ของ YouTube ได้เลย (รองรับ Shorts)" })}
      <div class="ad-yt" data-ytp>${d.yt ? `<img src="https://i.ytimg.com/vi/${esc(d.yt)}/hqdefault.jpg" alt="">` : ""}</div>
      ${fBi(d, "title", "ชื่อคลิป", { req: true, area: true, rows: 2 })}
      ${fPosted(d, "posted")}`,
    check: d => [!ytId(d.yt) && "ใส่ลิงก์ YouTube ให้ถูกต้อง", !thOf(d.title).trim() && "ใส่ชื่อคลิป (ภาษาไทย)"],
    fix: d => { d.yt = ytId(d.yt); if (/^yt-new-/.test(d.id)) { let id = "yt-" + d.yt; while (S.content.videos.some(v => v.id === id && v !== d)) id += "-" + rnd(); d.id = id; } },
    onField: (el, d, box) => { if (el.dataset.b === "yt") { const id = ytId(el.value); $("[data-ytp]", box).innerHTML = id ? `<img src="https://i.ytimg.com/vi/${esc(id)}/hqdefault.jpg" alt="">` : ""; } }
  }
};

/* ---------------- home of the back-office ---------------- */
function homeView() {
  return {
    title: "หลังบ้าน · จัดการเนื้อหา",
    acts: `<button class="ad-btn sm" type="button" data-stats>📊 สถิติ</button>`,
    html: () => {
      const c = S.content, n = k => c[k].length;
      const card = (go, icon, name, sub) => `<button class="ad-card" type="button" data-open="${go}"><span class="i">${icon}</span><b>${name}</b><small>${sub}</small></button>`;
      return `<div class="ad-stat"><span>อัปเดตล่าสุด: <b style="color:#e6edf2">${esc(fmtPosted(c.updated))}</b></span><span>แก้แล้วกด <b style="color:#22d3ee">บันทึกขึ้นเว็บ</b> ด้านล่าง</span></div>
        <div class="ad-grid">
          ${card("robots", "🏆", "การแข่งขัน", n("robots") + " โพสต์")}
          ${card("projects", "🛠", "โครงงาน", n("projects") + " โครงงาน")}
          ${card("designs", "📐", "โมเดล 3D", n("designs") + " ชิ้น")}
          ${card("certs", "📜", "เกียรติบัตร", n("certs") + " ใบ")}
          ${card("photos", "🖼", "รูปภาพ", n("photos") + " รูป")}
          ${card("videos", "▶", "วิดีโอ", n("videos") + " คลิป")}
          ${card("me", "👤", "โปรไฟล์ & เกี่ยวกับ", "รูป ชื่อ ป้าย การศึกษา ติดต่อ")}
          ${card("home", "🏠", "หน้าแรก", "โพสต์เด่น · ผลงานเด่น · ไทม์ไลน์")}
        </div>
        <div class="ad-acts"><button class="ad-btn pri" type="button" data-new="robots">＋ โพสต์การแข่งขันใหม่</button><button class="ad-btn" type="button" data-pvh>👁 ดูตัวอย่างหน้าเว็บ</button><span class="sp"></span>
          <button class="ad-btn" type="button" data-out>ออกจากระบบ</button></div>
        <p class="ad-hint" style="margin-top:14px">เกรดเฉลี่ย (GPAX) และจำนวนภาคเรียน แก้ได้ที่ 📊 สถิติ → ⚙️ ตั้งค่าเว็บ</p>`;
    },
    wire: box => {
      box.addEventListener("click", e => {
        const g = e.target.closest("[data-open]"), nw = e.target.closest("[data-new]");
        if (g) { const k = g.dataset.open; go(k === "photos" ? photosView() : k === "me" ? meView() : k === "home" ? homeSetView() : listView(k)); }
        else if (nw) openEditor(nw.dataset.new, -1);
        else if (e.target.closest("[data-out]")) logout();
        else if (e.target.closest("[data-pvh]")) openPreview("home");
      });
      const st = $("[data-stats]", S.root); if (st) st.onclick = () => { if (dirty()) { toast("บันทึกขึ้นเว็บก่อน แล้วค่อยไปหน้าสถิติ"); return; } leave(); setTimeout(() => HOOK.openStats && HOOK.openStats(), 250); };
    }
  };
}
async function logout() {
  if (dirty()) { const a = await ask("ออกจากระบบ?", "การแก้ไขที่ยังไม่ได้บันทึกขึ้นเว็บจะหายไป", [["ออกจากระบบ", "dng"], ["ยกเลิก", ""]]); if (a !== 0) return; }
  try { await api("logout"); } catch (e) {}
  tokSet(""); S.token = ""; S.content = null; S.orig = ""; S.pend.clear(); S.stack = []; swap(loginView("ออกจากระบบแล้ว"));
}

/* ---------------- list of posts in a section ---------------- */
function listView(key) {
  const sec = SEC[key]; let filt = "all";
  return {
    title: sec.name, tab: TAB[key],
    html: () => {
      const list = S.content[key];
      const th = it => { const t = sec.thumb(it); return t ? (t.startsWith("yt:") ? `<img src="https://i.ytimg.com/vi/${esc(t.slice(3))}/mqdefault.jpg" alt="">` : imgTag(t)) : sec.icon; };
      return `<div class="ad-acts" style="margin:0 0 14px;padding:0;border:0"><button class="ad-btn pri" type="button" data-new>＋ เพิ่ม${sec.noun}ใหม่</button><span class="sp"></span><small style="color:#7f909c">${list.length} รายการ</small></div>
        ${sec.filter ? `<div class="ad-chips">${[["all", "ทั้งหมด"]].concat(sec.filter).map(([k, t]) => `<button type="button" data-flt="${k}" class="${k === filt ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}
        ${key === "robots" ? `<p class="ad-note">ลำดับในรายการนี้ = ลำดับบนเว็บ (บนสุดแสดงก่อน) · ใช้ปุ่ม ↑ ↓ จัดลำดับ</p>` : ""}
        ${list.map((it, i) => filt !== "all" && it.type !== filt ? "" : `<div class="ad-item"><button type="button" class="th" data-e="${i}" aria-label="แก้ไข">${th(it)}</button>
          <button type="button" class="tx" data-e="${i}" style="background:none;border:0;padding:0;text-align:left">
            <b>${esc(thOf(it.title) || "(ยังไม่มีชื่อ)")}</b><small>${(sec.tags ? sec.tags(it) : []).map(t => `<span class="tag">${t}</span>`).join("")}${esc(sec.sub(it))}</small></button>
          <span class="ad-ord"><button type="button" data-m="${i}" data-d="-1" aria-label="เลื่อนขึ้น"${i ? "" : " disabled"}>${IC.up}</button><button type="button" data-m="${i}" data-d="1" aria-label="เลื่อนลง"${i < list.length - 1 ? "" : " disabled"}>${IC.dn}</button></span></div>`).join("")}`;
    },
    wire: box => {
      box.addEventListener("click", e => {
        const ed = e.target.closest("[data-e]"), mv = e.target.closest("[data-m]"), f = e.target.closest("[data-flt]");
        if (e.target.closest("[data-new]")) openEditor(key, -1);
        else if (ed) openEditor(key, +ed.dataset.e);
        else if (f) { filt = f.dataset.flt; refresh(); }
        else if (mv) {
          const list = S.content[key], i = +mv.dataset.m, j = i + +mv.dataset.d; if (j < 0 || j >= list.length) return;
          [list[i], list[j]] = [list[j], list[i]]; note(`จัดลำดับ${sec.name}`); refresh();
        }
      });
    }
  };
}
function note(t) { if (!S.log.includes(t)) S.log.push(t); }

/* ---------------- editor for one post ---------------- */
function openEditor(key, idx) {
  const sec = SEC[key], isNew = idx < 0;
  const d = isNew ? sec.make() : clone(S.content[key][idx]);
  if (typeof d.title === "string") d.title = bi(d.title, d.title);      /* older posts kept a plain-text title */
  const start = JSON.stringify(d), base = JSON.parse(start), skip = new Set();
  let errs = [];
  const view = {
    title: (isNew ? "เพิ่ม" : "แก้ไข") + sec.noun,
    acts: `<button class="ad-btn sm" type="button" data-trall>${IC.tr}แปลช่องที่ว่าง</button>`,
    dirty: () => JSON.stringify(d) !== start,
    previewApply: c => { const x = clone(d); if (sec.fix) sec.fix(x); const y = cleanAll(x); if (isNew) c[key].unshift(y); else c[key][idx] = y; },
    html: () => `${errBox(errs)}
      ${sec.form(d)}
      <div class="ad-acts">${isNew ? "" : `<button class="ad-btn dng" type="button" data-del>ลบ${sec.noun}นี้</button>`}<span class="sp"></span>
        <button class="ad-btn" type="button" data-pv>👁 ดูตัวอย่าง</button><button class="ad-btn" type="button" data-keep>เก็บไว้ก่อน</button><button class="ad-btn pri" type="button" data-pubnow>บันทึกขึ้นเว็บเลย</button></div>`,
    wire: box => {
      bindForm(box, d, el => sec.onField && sec.onField(el, d, box));
      const tra = $("[data-trall]", S.root); if (tra) tra.onclick = () => trAll(d, box, tra);
      $("[data-keep]", box).onclick = () => keep(false);
      $("[data-pubnow]", box).onclick = () => keep(true);
      const del = $("[data-del]", box); if (del) del.onclick = () => remove();
      $("[data-pv]", box).onclick = () => openPreview(TAB[key]);
    }
  };
  async function keep(publishNow) {
    errs = sec.check(d).filter(Boolean);
    if (errs.length) { refresh(); $(".ad-main", S.root).scrollTop = 0; return; }
    if (!await ensureEn(d, base, skip)) return;
    if (sec.fix) sec.fix(d);
    if ("posted" in d && !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(d.posted || "")) d.posted = nowLocal();
    const clean = cleanAll(d);
    const list = S.content[key];
    if (isNew) { list.unshift(clean); note(`เพิ่ม${sec.noun}: ${thOf(clean.title).slice(0, 40)}`); }
    else { list[idx] = clean; if (JSON.stringify(clean) !== start) note(`แก้ไข${sec.noun}: ${thOf(clean.title).slice(0, 40)}`); }
    popView();
    if (publishNow) setTimeout(publish, 350); else toast("เก็บแล้ว — ยังไม่ขึ้นเว็บจนกว่าจะกด \"บันทึกขึ้นเว็บ\"", 3200);
  }
  async function remove() {
    const it = S.content[key][idx], c = S.content;
    if (sec.min && c[key].length <= sec.min) { await ask("ลบไม่ได้", `ต้องมี${sec.name}อย่างน้อย ${sec.min} รายการ`, [["ตกลง", "pri"]]); return; }
    if (key === "robots" && c.featured && c.featured.post === it.id) {
      await ask("ลบไม่ได้ (ยัง)", "โพสต์นี้ถูกตั้งเป็น \"โพสต์เด่น\" บนหน้าแรก — ไปที่ หน้าแรก → โพสต์เด่น แล้วเลือกโพสต์อื่นก่อน", [["ตกลง", "pri"]]); return;
    }
    const nj = key === "robots" ? c.journey.filter(j => j.post === it.id).length : 0;
    const nh = c.highlights.filter(h => h.ref === it.id).length;
    const extra = [nj && `จุดในไทม์ไลน์ ${nj} จุด`, nh && `ผลงานเด่น ${nh} รายการ`].filter(Boolean).join(" และ ");
    const a = await ask(`ลบ "${thOf(it.title).slice(0, 60)}"?`, `${extra ? "จะลบ " + extra + " ที่ลิงก์มาที่โพสต์นี้ด้วย\n" : ""}รูป/ไฟล์ที่ไม่มีโพสต์อื่นใช้จะถูกลบตอนกดบันทึกขึ้นเว็บ`, [["ลบ", "dng"], ["ยกเลิก", ""]]);
    if (a !== 0) return;
    c[key].splice(idx, 1);
    c.journey = c.journey.filter(j => j.post !== it.id);
    c.highlights = c.highlights.filter(h => h.ref !== it.id);
    note(`ลบ${sec.noun}: ${thOf(it.title).slice(0, 40)}`);
    popView(); toast("ลบแล้ว — กด \"บันทึกขึ้นเว็บ\" เพื่อให้หายจากเว็บจริง", 3200);
  }
  go(view);
}
/* before keeping: any Thai text without English? translate it, show it, and let the owner check first */
/* Thai edited but English left as it was → probably out of date */
function staleEn(obj, base, skip) {
  const out = [], J = x => JSON.stringify(x == null ? "" : x);
  (function walk(v, p) {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, p ? p + "." + i : String(i))); return; }
    if (!v || typeof v !== "object") return;
    if ("th" in v || "en" in v) {
      const o = base && getP(base, p);
      if (o && typeof o === "object" && J(v.th) !== J(o.th) && J(v.en) === J(o.en) && J(o.en) !== '""' && J(o.en) !== "[]" && !skip.has(p)) out.push(p);
      return;
    }
    for (const k in v) walk(v[k], p ? p + "." + k : k);
  })(obj, "");
  return out;
}
/* before keeping: Thai without English, or Thai changed under old English? offer to translate, show it, let the owner check */
async function ensureEn(obj, base, skip) {
  skip = skip || new Set();
  const miss = missingEn(obj), stale = base ? staleEn(obj, base, skip) : [];
  if (!miss.length && !stale.length) return true;
  const parts = [miss.length && `ยังไม่มีภาษาอังกฤษ ${miss.length} ช่อง`, stale.length && `แก้ภาษาไทยแล้วแต่ภาษาอังกฤษยังเป็นของเดิม ${stale.length} ช่อง`].filter(Boolean);
  const a = await ask(parts.join(" · "), "ให้แปลอัตโนมัติก่อนไหม? ระบบจะใส่คำแปลให้ (ช่องสีเหลือง) แล้วให้ตรวจ/แก้ก่อนกดอีกครั้ง",
    [["แปลให้", "pri"], [miss.length ? "ไม่ต้อง ใช้ตามที่มี" : "ใช้ภาษาอังกฤษเดิม", ""], ["ยกเลิก", ""]]);
  if (a === 1) {
    miss.forEach(p => { const v = getP(obj, p); v.en = Array.isArray(v.th) ? v.th.slice() : v.th; });
    stale.forEach(p => skip.add(p));
    return true;
  }
  if (a !== 0) return false;
  const all = miss.concat(stale);
  try {
    toast("กำลังแปล " + all.length + " ช่อง…", 30000);
    await translatePaths(obj, all);
    all.forEach(p => skip.add(p));
    refresh(); fillEn($(".ad-in", S.root), obj, all);
    const first = $(".miss", S.root); if (first) first.scrollIntoView({ block: "center" });
    toast("แปลแล้ว (ช่องสีเหลือง) — ตรวจคำ แล้วกดอีกครั้ง", 4500);
  } catch (e) { if (e.code !== "cancelled") toast(msgOf(e), 4500); }
  return false;
}
async function trAll(obj, box, btn) {
  const miss = missingEn(obj);
  if (!miss.length) { toast("ทุกช่องมีภาษาอังกฤษแล้ว"); return; }
  btn.disabled = true; toast("กำลังแปล " + miss.length + " ช่อง…", 30000);
  try { await translatePaths(obj, miss); fillEn($(".ad-in", S.root), obj, miss); toast("แปลแล้ว " + miss.length + " ช่อง (ช่องสีเหลือง) — ตรวจคำได้เลย", 3500); }
  catch (e) { if (e.code !== "cancelled") toast(msgOf(e), 4500); }
  finally { btn.disabled = false; }
}

/* ---------------- photos gallery ---------------- */
function photosView() {
  return {
    title: "รูปภาพ", tab: "photos",
    html: () => {
      const ph = S.content.photos;
      return `<p class="ad-note">แก้ที่นี่มีผลทันทีในหลังบ้าน (ยังไม่ขึ้นเว็บจนกว่าจะกดบันทึก) · ★ = แสดงในแถบรูปเลื่อนของหน้าแรก (คอม) · ‹ › = เลื่อนลำดับ · แตะรูป = ตั้งจุดโฟกัส</p>
        <div class="ad-add" style="margin:0 0 14px"><button type="button" class="ad-btn pri" data-add>＋ เพิ่มรูป (เลือกได้หลายรูป)</button><span style="flex:1"></span><small style="color:#7f909c;align-self:center">${ph.length} รูป</small></div>
        <div class="ad-imgs">${ph.map((p, i) => `<div class="ad-tile">${imgTag(p.src, focusOf(p.src), ` data-focus="${esc(p.src)}" role="button" tabindex="0" aria-label="ตั้งจุดโฟกัส"`)}${fpBadge(focusOf(p.src))}${S.pend.has(p.src) ? '<span class="new">ใหม่</span>' : ""}
          <div class="ctl"><button type="button" data-mv="${i}" data-d="-1" aria-label="เลื่อนไปก่อน"${i ? "" : " disabled"}>${IC.left}</button>
          <button type="button" data-home="${i}" class="${p.home ? "on" : ""}" aria-label="แสดงในหน้าแรก">★</button>
          <button type="button" data-del="${i}" aria-label="ลบรูปนี้">${IC.del}</button>
          <button type="button" data-mv="${i}" data-d="1" aria-label="เลื่อนไปหลัง"${i < ph.length - 1 ? "" : " disabled"}>${IC.right}</button></div></div>`).join("")}</div>`;
    },
    wire: box => {
      const fcs = async el => { const src = el.dataset.focus, v = await pickFocus(src, focusOf(src)); if (v !== null) { setFocus(src, v); refresh(); } };
      box.addEventListener("keydown", e => { const f = e.target.closest("[data-focus]"); if (f && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); fcs(f); } });
      box.addEventListener("click", async e => {
        const fe = e.target.closest("[data-focus]"); if (fe) { fcs(fe); return; }
        const ph = S.content.photos, b = e.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-add")) {
          const files = await pickFiles("image/*", true); if (!files.length) return;
          const got = await addImages(files, "images/photos/", "photo", 2000);
          ph.unshift(...got.map(g => ({ src: g.path, ar: g.ar, home: false }))); note("เพิ่มรูปในหมวดรูปภาพ"); refresh();
        } else if (b.dataset.mv != null) {
          const i = +b.dataset.mv, j = i + +b.dataset.d; if (j < 0 || j >= ph.length) return;
          [ph[i], ph[j]] = [ph[j], ph[i]]; note("จัดลำดับรูปภาพ"); refresh();
        } else if (b.dataset.home != null) {
          const p = ph[+b.dataset.home]; p.home = !p.home; note("ตั้งค่ารูปหน้าแรก"); refresh();
        } else if (b.dataset.del != null) {
          const a = await ask("ลบรูปนี้ออกจากหมวดรูปภาพ?", "ถ้ารูปนี้ไม่ได้ใช้ในโพสต์อื่น ไฟล์จะถูกลบตอนกดบันทึกขึ้นเว็บ", [["ลบ", "dng"], ["ยกเลิก", ""]]);
          if (a !== 0) return; ph.splice(+b.dataset.del, 1); note("ลบรูปในหมวดรูปภาพ"); refresh();
        }
      });
    }
  };
}

/* ---------------- profile & about ---------------- */
function meView() {
  const d = clone(S.content.me), start = JSON.stringify(d), base = JSON.parse(start), skip = new Set();
  let errs = [];
  NEWROW["badges"] = () => bi();
  NEWROW["education"] = () => ({ id: "edu-" + rnd(), school: bi(), level: bi(), program: bi() });
  const view = {
    title: "โปรไฟล์ & เกี่ยวกับ",
    acts: `<button class="ad-btn sm" type="button" data-trall>${IC.tr}แปลช่องที่ว่าง</button>`,
    dirty: () => JSON.stringify(d) !== start,
    html: () => `${errBox(errs)}<div class="ad-sec">รูป</div>
      ${fImg(d, "photo", "รูปโปรไฟล์", { req: true, pre: "profile", max: 1200, hint: "รูปสี่เหลี่ยมจัตุรัส หน้าอยู่กลางภาพ จะสวยที่สุด" })}
      ${fImg(d, "cover", "รูปปก (มือถือ / แท็บเล็ต)", { pre: "cover", wide: true })}
      ${fImg(d, "coverPC", "รูปพื้นหลังหน้าแรก (คอม)", { pre: "cover-pc", wide: true, max: 2400 })}
      <div class="ad-sec">ชื่อและแนะนำตัว</div>
      ${fBi(d, "name", "ชื่อ–นามสกุล", { req: true })}
      ${fBi(d, "tagline", "คำโปรย (ใต้ชื่อ)", { area: true, rows: 2 })}
      ${fBi(d, "story", "เรื่องของผม (หน้าแรก คอม)", { area: true, rows: 4, hint: "ใส่ [[ ]] ครอบคำที่อยากให้เป็นสีฟ้า เช่น [[เส้นทางวิศวกรรม]]" })}
      ${fRows(d, "badges", "ป้ายใต้ชื่อ (แนะนำ 4 ป้าย)", (p) => fBi(d, p, "", {}), { add: "เพิ่มป้าย", name: (b, i) => "ป้าย " + (i + 1) })}
      <div class="ad-sec">การศึกษา</div>
      ${fBi(d, "program", "แผนการเรียน (บรรทัดแนะนำตัว)")}
      ${fBi(d, "school", "โรงเรียน (บรรทัดแนะนำตัว)")}
      ${fBi(d, "province", "จังหวัด")}
      ${fRows(d, "education", "ประวัติการศึกษา", (p) => fBi(d, p + ".school", "โรงเรียน", { req: true }) + fBi(d, p + ".level", "ระดับ") + fBi(d, p + ".program", "แผนการเรียน") +
        fCheck(d, p + ".gpa", "แสดงเกรดเฉลี่ยในแถวนี้", { hint: "ใช้ค่าจาก 📊 สถิติ → ⚙️ ตั้งค่าเว็บ" }), { add: "เพิ่มโรงเรียน", name: e => thOf(e.school) || "โรงเรียนใหม่" })}
      <div class="ad-sec">ช่องทางติดต่อ</div>
      ${fText(d, "email", "อีเมล", { type: "email", req: true })}
      <div class="ad-two">${fText(d, "instagram.handle", "Instagram (ชื่อผู้ใช้ ไม่ต้องมี @)")}${fText(d, "instagram.url", "ลิงก์ Instagram", { type: "url" })}</div>
      <div class="ad-two">${fText(d, "facebook.name", "ชื่อที่แสดงของ Facebook")}${fText(d, "facebook.url", "ลิงก์ Facebook", { type: "url" })}</div>
      <div class="ad-sec">เกี่ยวกับ</div>
      ${fBi(d, "about", "เกี่ยวกับผม (หน้าเกี่ยวกับ)", { area: true, rows: 5 })}
      ${fBi(d, "aboutShort", "เกี่ยวกับผม แบบสั้น", { area: true, rows: 3 })}
      ${fArea(d, "skills", "ทักษะ / เครื่องมือ", { t: "tags", rows: 1, hint: "คั่นด้วยจุลภาค ( , ) · ลำดับแรก ๆ จะได้ไอคอนในมือถือ" })}
      <div class="ad-acts"><span class="sp"></span><button class="ad-btn" type="button" data-pv>👁 ดูตัวอย่าง</button><button class="ad-btn" type="button" data-keep>เก็บไว้ก่อน</button><button class="ad-btn pri" type="button" data-pubnow>บันทึกขึ้นเว็บเลย</button></div>`,
    previewApply: c => { c.me = cleanAll(clone(d)); },
    wire: box => {
      bindForm(box, d);
      $("[data-pv]", box).onclick = () => openPreview("about");
      const tra = $("[data-trall]", S.root); if (tra) tra.onclick = () => trAll(d, box, tra);
      $("[data-keep]", box).onclick = () => keep(false); $("[data-pubnow]", box).onclick = () => keep(true);
    }
  };
  async function keep(now) {
    errs = [!thOf(d.name).trim() && "ใส่ชื่อ", !d.photo && "ใส่รูปโปรไฟล์", !/^\S+@\S+\.\S+$/.test(d.email || "") && "อีเมลไม่ถูกต้อง",
      (d.education || []).some(e => !thOf(e.school).trim()) && "ใส่ชื่อโรงเรียนให้ครบทุกแถว"].filter(Boolean);
    if (errs.length) { refresh(); $(".ad-main", S.root).scrollTop = 0; return; }
    if (!await ensureEn(d, base, skip)) return;
    (d.education || []).forEach(e => { if (!e.gpa) delete e.gpa; ["level", "program"].forEach(k => { if (e[k] && !thOf(e[k]).trim()) delete e[k]; }); });
    if (d.instagram) d.instagram.handle = String(d.instagram.handle || "").replace(/^@/, "");
    S.content.me = cleanAll(d); if (JSON.stringify(S.content.me) !== start) note("แก้ไขโปรไฟล์");
    popView(); if (now) setTimeout(publish, 350); else toast("เก็บแล้ว — ยังไม่ขึ้นเว็บจนกว่าจะกด \"บันทึกขึ้นเว็บ\"", 3200);
  }
  return view;
}

/* ---------------- home page: featured post, highlights, journey ---------------- */
function homeSetView() {
  const d = clone({ featured: S.content.featured, highlights: S.content.highlights, journey: S.content.journey }), start = JSON.stringify(d), base = JSON.parse(start), skip = new Set();
  let errs = [];
  NEWROW["highlights"] = () => ({ type: "robot", ref: S.content.robots[0].id, gold: true, icon: "🏆", t: bi(), s: bi(), pic: "" });
  NEWROW["journey"] = () => ({ post: S.content.robots[0].id, date: bi(), kind: "gold", t: bi(), s: bi() });
  const HLT = [["robot", "🏆 โพสต์การแข่งขัน"], ["project", "🛠 โครงงาน"], ["design", "📐 หมวดโมเดล 3D"], ["certs", "📜 หมวดเกียรติบัตร"]];
  const view = {
    title: "หน้าแรก",
    acts: `<button class="ad-btn sm" type="button" data-trall>${IC.tr}แปลช่องที่ว่าง</button>`,
    dirty: () => JSON.stringify(d) !== start,
    html: () => `${errBox(errs)}<div class="ad-sec">โพสต์เด่น (การ์ดใหญ่บนสุดของหน้าแรก)</div>
      ${fSel(d, "featured.post", "โพสต์ที่ลิงก์ไป (ใช้รูปปกของโพสต์นี้)", robotOpts(), { req: true })}
      ${fBi(d, "featured.kicker", "ข้อความเล็กด้านบน", { ph: "แชมป์ระดับนานาชาติ" })}
      ${fBi(d, "featured.title", "หัวข้อ", { req: true })}
      ${fBi(d, "featured.sub", "คำอธิบาย", { area: true, rows: 2 })}
      <div class="ad-sec">ผลงานเด่น</div>
      <p class="ad-note">มือถือจะไม่แสดงอันที่ลิงก์ไปโพสต์เดียวกับโพสต์เด่น (กันซ้ำ) · หมวดโมเดล 3D และเกียรติบัตร นับจำนวนให้อัตโนมัติ</p>
      ${fRows(d, "highlights", "", (p, h) => `<div class="ad-two">${fSel(d, p + ".type", "ลิงก์ไปที่", HLT, { redraw: true })}
          ${h.type === "robot" ? fSel(d, p + ".ref", "โพสต์", robotOpts(), { req: true }) : h.type === "project" ? fSel(d, p + ".ref", "โครงงาน", projOpts(), { req: true }) : "<div></div>"}</div>
        <div class="ad-two">${fText(d, p + ".icon", "ไอคอน (อีโมจิ)", { ph: "🏆" })}${fCheck(d, p + ".gold", "ไอคอนพื้นสีทอง")}</div>
        ${fBi(d, p + ".t", "หัวข้อ", { req: h.type !== "certs" })}
        ${h.type === "robot" || h.type === "project" ? fBi(d, p + ".s", "ข้อความรอง", { area: true, rows: 2 }) : ""}
        ${fImg(d, p + ".pic", "รูป (หน้าแรกมือถือ / คอม)", { pre: "hl", wide: true })}`, { add: "เพิ่มผลงานเด่น", name: (h, i) => (i + 1) + ". " + (thOf(h.t) || (HLT.find(x => x[0] === h.type) || [, ""])[1]) })}
      <div class="ad-sec">เส้นทางการแข่งขัน (ไทม์ไลน์)</div>
      <p class="ad-note">เรียงจาก <b>เก่า → ใหม่</b> (แถวล่างสุด = ล่าสุด) · บนเว็บจะแสดงล่าสุดก่อน</p>
      ${fRows(d, "journey", "", (p) => `<div class="ad-two">${fSel(d, p + ".post", "โพสต์ที่ลิงก์ไป", robotOpts(), { req: true })}${fSel(d, p + ".kind", "ไอคอน", KIND)}</div>
        ${fBi(d, p + ".date", "ช่วงเวลา", { ph: "ส.ค. 2569" })}${fBi(d, p + ".t", "หัวข้อ", { req: true })}${fBi(d, p + ".s", "ข้อความรอง", { area: true, rows: 2 })}`, { add: "เพิ่มจุดในไทม์ไลน์", name: (j, i) => (i + 1) + ". " + (thOf(j.t) || "จุดใหม่") })}
      <div class="ad-acts"><span class="sp"></span><button class="ad-btn" type="button" data-pv>👁 ดูตัวอย่าง</button><button class="ad-btn" type="button" data-keep>เก็บไว้ก่อน</button><button class="ad-btn pri" type="button" data-pubnow>บันทึกขึ้นเว็บเลย</button></div>`,
    previewApply: c => { const x = cleanAll(clone(d)); c.featured = x.featured; c.highlights = x.highlights; c.journey = x.journey; },
    wire: box => {
      $("[data-pv]", box).onclick = () => openPreview("home");
      bindForm(box, d, el => {
        const m = /^highlights\.(\d+)\.type$/.exec(el.dataset.b);
        if (m) { const h = d.highlights[+m[1]]; if (h.type === "robot") h.ref = S.content.robots[0].id; else if (h.type === "project") h.ref = S.content.projects[0].id; else delete h.ref; }
      });
      const tra = $("[data-trall]", S.root); if (tra) tra.onclick = () => trAll(d, box, tra);
      $("[data-keep]", box).onclick = () => keep(false); $("[data-pubnow]", box).onclick = () => keep(true);
    }
  };
  async function keep(now) {
    d.highlights.forEach(h => { if (h.type === "design" || h.type === "certs") { delete h.ref; if (!h.s || !thOf(h.s)) h.s = bi(); } if (!h.pic) delete h.pic; });
    errs = [!thOf(d.featured.title).trim() && "ใส่หัวข้อโพสต์เด่น", d.highlights.some(h => h.type !== "certs" && !thOf(h.t).trim()) && "ใส่หัวข้อผลงานเด่นให้ครบ",
      d.journey.some(j => !thOf(j.t).trim()) && "ใส่หัวข้อไทม์ไลน์ให้ครบ"].filter(Boolean);
    if (errs.length) { refresh(); $(".ad-main", S.root).scrollTop = 0; return; }
    if (!await ensureEn(d, base, skip)) return;
    const c = cleanAll(d);
    S.content.featured = c.featured; S.content.highlights = c.highlights; S.content.journey = c.journey;
    if (JSON.stringify(c) !== start) note("แก้ไขหน้าแรก");
    popView(); if (now) setTimeout(publish, 350); else toast("เก็บแล้ว — ยังไม่ขึ้นเว็บจนกว่าจะกด \"บันทึกขึ้นเว็บ\"", 3200);
  }
  return view;
}

/* ---------------- the bottom bar: unsaved changes / publishing / live ---------------- */
function barH() { if (S.root) S.root.style.setProperty("--barh", ($(".ad-bar", S.root).offsetHeight || 0) + "px"); }
function bar(state) {
  const b = S.root && $(".ad-bar", S.root); if (!b) return;
  if (state) S.barState = state;
  const st = S.barState;
  if (S.busy && st) { b.hidden = false; b.className = "ad-bar"; b.innerHTML = `<div class="t"><b>⏳ ${esc(st.text)}</b>${st.p != null ? `<div class="ad-prog"><i style="width:${Math.round(st.p * 100)}%"></i></div>` : ""}</div>`; barH(); return; }
  if (dirty() && S.content && S.view && !(S.view.dirty)) {
    b.hidden = false; b.className = "ad-bar";
    b.innerHTML = `<div class="t"><b>● มีการแก้ไขที่ยังไม่ขึ้นเว็บ${S.log.length > 1 ? ` (${S.log.length} อย่าง)` : ""}</b><small>${esc(S.log[S.log.length - 1] || "แก้ไขเนื้อหา")}</small></div>
      <button class="ad-btn ghost" type="button" data-undo>ยกเลิก</button><button class="ad-btn" type="button" data-pv>👁 ตัวอย่าง</button><button class="ad-btn pri" type="button" data-pub>บันทึกขึ้นเว็บ</button>`;
    $("[data-pub]", b).onclick = publish; $("[data-undo]", b).onclick = undoAll; $("[data-pv]", b).onclick = () => openPreview(S.view && S.view.tab); barH(); return;
  }
  if (S.pub && !dirty()) {
    const p = S.pub; b.hidden = false;
    if (p.state === "wait") { b.className = "ad-bar ok"; b.innerHTML = `<div class="t"><b>✓ บันทึกขึ้น GitHub แล้ว</b><br>กำลังรอเว็บอัปเดต (ปกติ 1–2 นาที)…</div><div class="ad-spin" style="width:22px;height:22px;border-width:2px"></div>`; }
    else if (p.state === "live") { b.className = "ad-bar ok"; b.innerHTML = `<div class="t"><b>✅ ขึ้นเว็บแล้ว</b><br>คนที่เปิดเว็บตอนนี้จะเห็นของใหม่</div><button class="ad-btn pri" type="button" data-see>ดูหน้าเว็บ</button>`; $("[data-see]", b).onclick = () => { leave(); }; }
    else { b.className = "ad-bar"; b.innerHTML = `<div class="t"><b>✓ บันทึกแล้ว</b><br>เว็บยังไม่อัปเดตหลังรอ 5 นาที — GitHub อาจช้า ลองเปิดเว็บใหม่อีกครั้งภายหลัง</div><button class="ad-btn" type="button" data-hide>ปิด</button>`; $("[data-hide]", b).onclick = () => { S.pub = null; bar(); }; }
    barH(); return;
  }
  b.hidden = true; b.innerHTML = ""; barH();
}
async function undoAll() {
  const a = await ask("ยกเลิกการแก้ไขทั้งหมด?", "จะกลับไปเป็นเหมือนบนเว็บตอนนี้ (" + S.log.length + " อย่างที่แก้จะหายไป)", [["ยกเลิกการแก้ไข", "dng"], ["ไม่", ""]]);
  if (a !== 0) return;
  S.content = JSON.parse(S.orig); S.log = [];
  S.stack = []; swap(homeView());
}

/* ---------------- publish: upload files one by one, then one commit ---------------- */
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(err("read")); r.readAsDataURL(blob); });
async function protectedNames() {
  if (S.protect) return S.protect;
  const t = await (await fetch(BASE + "index.html?v=" + Date.now(), { cache: "no-store" })).text();
  if (t.length < 1000) throw err("network");
  S.protect = t; return t;
}
async function publish() {
  if (S.busy || !dirty()) return;
  S.busy = true;
  const uploaded = [];
  try {
    const content = S.content, now = filesIn(content);
    if (content.focus) { for (const k in content.focus) if (!now.has(k)) delete content.focus[k]; if (!Object.keys(content.focus).length) delete content.focus; }
    /* 1) new files that are actually used */
    const need = [...S.pend.keys()].filter(p => { const x = S.pend.get(p); return !x.sha && (now.has(p) || (x.thumbOf && now.has(x.thumbOf))); });
    const total = need.reduce((a, p) => a + S.pend.get(p).blob.size, 0) || 1; let sent = 0;
    for (let i = 0; i < need.length; i++) {
      const p = need[i], x = S.pend.get(p);
      bar({ text: `อัปโหลดไฟล์ ${i + 1}/${need.length} (${(x.blob.size / 1048576).toFixed(1)} MB)…`, p: sent / total });
      let d;
      try { d = await call("upload", { path: p, base64: await b64(x.blob) }); }
      catch (e) { if (e.code === "bad_response") throw err("upload_failed"); throw e; }
      x.sha = d.sha; sent += x.blob.size;
    }
    S.pend.forEach((x, p) => { if (x.sha && (now.has(p) || (x.thumbOf && now.has(x.thumbOf)))) uploaded.push({ path: p, sha: x.sha }); });
    /* 2) files nothing points at any more (never ones the page itself uses) */
    const unused = async base => {
      const out = [];
      try {
        const page = await protectedNames();
        [...filesIn(base)].filter(p => !now.has(p)).forEach(p => {
          if (page.includes(fname(p))) return;
          out.push(p);
          if (/^images\/(photos|certs)\//.test(p)) out.push(TH(p));
        });
      } catch (e) { return []; }
      return out;
    };
    const remove = await unused(JSON.parse(S.orig));
    /* 3) one commit with everything */
    bar({ text: "กำลังบันทึกขึ้น GitHub…", p: 1 });
    const msg = S.log.join(" · ") || "อัปเดตเนื้อหา";
    let d;
    try { d = await call("commit", { content, files: uploaded, remove, baseContentSha: S.sha, message: msg }); }
    catch (e) {
      if (e.code !== "conflict") throw e;
      S.busy = false; bar();
      const a = await ask("มีการบันทึกจากเครื่องอื่น", "หลังจากเปิดหลังบ้านนี้ มีการบันทึกเนื้อหาจากอีกเครื่อง/อีกแท็บ\n• บันทึกทับ = ใช้เนื้อหาในหน้านี้ทั้งหมด (สิ่งที่อีกเครื่องแก้จะหาย)\n• โหลดใหม่ = เอาของล่าสุดมา (สิ่งที่แก้ในหน้านี้จะหาย)", [["บันทึกทับ", "dng"], ["โหลดใหม่", ""], ["ยกเลิก", ""]]);
      if (a === 1) { S.pend.clear(); start(); return; }
      if (a !== 0) return;
      S.busy = true; bar({ text: "กำลังบันทึกทับ…", p: 1 });
      const L = await call("load");
      d = await call("commit", { content, files: uploaded, remove: await unused(L.content), baseContentSha: L.contentSha, message: msg });
    }
    content.updated = d.updated; content.rev = d.rev;
    S.orig = JSON.stringify(content); S.sha = d.contentSha; S.log = [];
    S.busy = false; S.barState = null;
    S.pub = { rev: d.rev, t0: Date.now(), state: "wait" };
    bar(); if (S.view && S.view.title.startsWith("หลังบ้าน")) refresh();
    watchLive(d.rev);
  } catch (e) {
    S.busy = false; S.barState = null; bar();
    if (e.code === "cancelled") return;
    await ask("บันทึกไม่สำเร็จ", msgOf(e) + "\n\nการแก้ไขทั้งหมดยังอยู่ — กดบันทึกขึ้นเว็บอีกครั้งได้", [["ตกลง", "pri"]]);
  }
}
async function watchLive(rev) {
  while (S.pub && S.pub.rev === rev && S.pub.state === "wait") {
    await sleep(6000);
    try {
      const t = await (await fetch(BASE + "data/content.js?v=" + Date.now(), { cache: "no-store" })).text();
      const m = /"rev":\s*"([^"]+)"/.exec(t);
      if (m && m[1] === rev && S.pub && S.pub.rev === rev) { S.pub.state = "live"; bar(); if (!S.root) livePill(); return; }
    } catch (e) {}
    if (S.pub && S.pub.rev === rev && Date.now() - S.pub.t0 > 5 * 60e3) { S.pub.state = "slow"; bar(); return; }
  }
}

function livePill() {
  if ($("#admLive")) return;
  const b = document.createElement("button");
  b.id = "admLive"; b.type = "button"; b.textContent = "✅ เว็บอัปเดตแล้ว · แตะเพื่อโหลดหน้าใหม่";
  b.style.cssText = "position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:5200;padding:10px 16px;border-radius:999px;border:1px solid #22d3ee;background:#0d1318;color:#e6edf2;font:600 14px/1.3 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.45)";
  b.onclick = () => location.reload();
  document.body.appendChild(b);
}

/* ---------------- public entry ---------------- */
window.TKAdmin = {
  version: 2,
  open() {
    if (S.root) return;
    mount();
    if (!API) { swap({ title: "หลังบ้าน", html: () => `<div class="ad-load">ยังไม่ได้ใส่ URL ของ Apps Script (ADMIN_API) ใน index.html</div>` }); return; }
    if (S.content) { swap(homeView()); return; }      /* opened again in the same visit: keep the work */
    S.token = tokGet();
    if (S.token) start(); else swap(loginView(""));
  },
  previewData: () => S.pvData ? clone(S.pvData) : null,
  _state: S
};
})();
