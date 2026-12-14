// 運営用：マスタ（税務署一覧）の取得・差分・署名。外部ライブラリなし（Node 20以上）。
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto as crypto } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = join(here, "..", "..");
// アプリに入れてある版（公開用リポジトリでは tools/ に置いた写しを使う）
export const BUILTIN = [join(REPO, "src/core/masters/tax-offices.builtin.json"), join(here, "tax-offices.builtin.json")].find((p) => existsSync(p)) ?? join(here, "tax-offices.builtin.json");
export const KEY_DIR = join(homedir(), ".taxmate-master");
export const KEY_FILE = join(KEY_DIR, "ed25519-private.pkcs8.b64");
export const DRAFT = join(here, "draft", "tax_offices.draft.json");
/** 公開用のリポジトリ（cattail-taxmate-masters）を置いた場所。環境変数で変えられる */
export const PUBLISH_DIR = process.env.TAXMATE_MASTERS_REPO ?? join(REPO, "..", "cattail-taxmate-masters");
export const PUBLISHED = join(PUBLISH_DIR, "tax_offices.signed.json");
export const FORMAT = "taxmate-master-1";

const b64 = (u8) => Buffer.from(u8).toString("base64");

// ---------- 国税庁のページから取る ----------
export const NTA_INDEX = "https://www.nta.go.jp/about/organization/access/map.htm";
const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/\s+/g, " ").trim();

async function getText(url) {
  const res = await fetch(url, { headers: { "user-agent": "TaxMate master-admin" } });
  if (!res.ok) throw new Error(`${url} を取得できません（${res.status}）`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let t = new TextDecoder("utf-8").decode(buf);
  if (/charset=["']?shift_jis/i.test(t.slice(0, 2000))) t = new TextDecoder("shift_jis").decode(buf);
  return t;
}

/** 都道府県ページのHTMLから [税務署名, 番号] を取り出す（1列目が名前、5桁の列が番号） */
export function parseOfficeRows(html) {
  const out = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => strip(m[1]));
    const code = cells.find((c) => /^\d{5}$/.test(c));
    if (code && cells[0]) out.push([cells[0].replace(/（.*?）/g, "").replace(/\(.*?\)/g, "").replace(/\s/g, ""), code]);
  }
  return out;
}

/** 国税庁の都道府県ページを全部取り、[都道府県, 税務署名, 番号] の一覧にする */
export async function fetchNta(log = () => {}) {
  const index = await getText(NTA_INDEX);
  const links = [];
  for (const m of index.matchAll(/<a[^>]+href="([^"]*\/location\/[a-z]*\.htm)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = new URL(m[1], NTA_INDEX).href;
    const pref = strip(m[2]);
    if (/[都道府県]$/.test(pref) && !links.some((l) => l.url === url)) links.push({ pref, url });
  }
  if (links.length !== 47) throw new Error(`都道府県のページが47ではありません（${links.length}）。国税庁のページの形が変わった可能性があります`);
  const offices = [];
  for (const { pref, url } of links) {
    const rows = parseOfficeRows(await getText(url));
    if (!rows.length) throw new Error(`${pref} の一覧を読めません（${url}）`);
    for (const [name, code] of rows) offices.push([pref, name, code]);
    log(`${pref} ${rows.length}署`);
  }
  return offices;
}

// ---------- 差分 ----------
/** 旧と新の一覧を番号で比べる */
export function diffOffices(before, after) {
  const b = new Map(before.map((o) => [o[2], o]));
  const a = new Map(after.map((o) => [o[2], o]));
  return {
    added: after.filter((o) => !b.has(o[2])),
    removed: before.filter((o) => !a.has(o[2])),
    renamed: after.filter((o) => b.has(o[2]) && (b.get(o[2])[1] !== o[1] || b.get(o[2])[0] !== o[0])).map((o) => ({ before: b.get(o[2]), after: o })),
  };
}

// ---------- 今のマスタ ----------
export function loadCurrent() {
  if (existsSync(PUBLISHED)) {
    const env = JSON.parse(readFileSync(PUBLISHED, "utf8"));
    return { master: JSON.parse(Buffer.from(env.payload, "base64").toString("utf8")), from: "公開中" };
  }
  return { master: JSON.parse(readFileSync(BUILTIN, "utf8")), from: "アプリに入っている版" };
}
export const latestOffices = (m) => [...m.versions].sort((x, y) => x.effective_from.localeCompare(y.effective_from)).at(-1).offices;

/** 次の版の名前（今日の日付.連番） */
export function nextVersion(prev) {
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const [pd, pn] = prev.split(".");
  return `${today}.${pd === today ? Number(pn) + 1 : 1}`;
}

/** アプリと同じ確認（壊れたものを出さない） */
export function validate(m) {
  const errs = [];
  for (const v of m.versions) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.effective_from)) errs.push(`施行日が不正：${v.effective_from}`);
    if (v.offices.length < 400) errs.push(`一覧が少なすぎます：${v.offices.length}`);
    const s = new Set();
    for (const o of v.offices) {
      if (!/^\d{5}$/.test(o[2])) errs.push(`番号が不正：${o.join(" ")}`);
      if (s.has(o[2])) errs.push(`番号が重複：${o[2]}`);
      s.add(o[2]);
    }
  }
  return errs;
}

// ---------- 鍵と署名 ----------
export async function keygen() {
  if (existsSync(KEY_FILE)) throw new Error(`鍵はもうあります：${KEY_FILE}（作り直すとアプリの公開鍵も替える必要があります）`);
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(KEY_FILE, b64(new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))), { mode: 0o600 });
  return b64(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
}

export async function signMaster(master) {
  if (!existsSync(KEY_FILE)) throw new Error("署名の鍵がありません。先に npm run master:keygen を実行してください");
  const key = await crypto.subtle.importKey("pkcs8", Buffer.from(readFileSync(KEY_FILE, "utf8").trim(), "base64"), { name: "Ed25519" }, false, ["sign"]);
  const payload = new TextEncoder().encode(JSON.stringify(master));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, payload));
  return JSON.stringify({ format: FORMAT, kind: master.kind, version: master.version, payload: b64(payload), signature: b64(sig) });
}
