// 日報のデータ層（2026-12 から月ごと・1件1ドキュメント）
//
// ■ 保存先
//   reports/{yyyy-mm}/rows/{id}  … 日報1件ずつ。{ ...日報, worker, ym, order }
//                                 ym は日付から決める（"2026/12/03" → "2026-12"）。日付のない日報は reports/_nodate/rows/{id}
//                                 order は同じ作業員の中の並び順（移しかえのときは前の配列の順番、新しく足すときは時刻の数）
//   db/main                      … 設定など（所課・単価・祝日・情報共有・ベスト報告書…）。日報（rows）はもう置かない
//
// ■ 読み方
//   開いたときは今月と先月（と日付なし）だけ読む。作業員は自分の日報だけ（where worker == 自分）。
//   管理者は月を選ぶとその月を読み足す。「全部の月を読む」でまとめて読む（バックアップの書き出しは必ず全部読んでから）。
//
// ■ 書き方
//   変えた日報だけ書く（putRows / deleteRows / patchRows）。db/main は変えた項目だけ updateDoc（saveSettings）。
//   「無ければ作る」「全部を上書きする」書き込みはしない（CLAUDE.md のデータ消失事故の教訓）。
//
// ■ 同じ現場に反映（作業員）
//   reportCrew/{yyyy-mm}/marks/{日付__現場__名前} … 「この人はこの日・この現場に日報がある」という目印 { rowId, worker, date, genba, ym }
//   日報を保存・削除するときに、同じまとめ書き込みでアプリが作り直す（移しかえのときはスクリプトが作る）
//   作業員は、自分の目印がある日・現場のほかの人の日報だけ読めて、点検の数などだけ書ける（ルールで止める）。
//   目印の名前の決め方はルール（firestore.rules の siteKey）・scripts/migrate-reports/plan.mjs と同じ（変えるときは3つとも直す）
//
// ■ 作業員に見せない項目（ドキュメントの一部だけ隠すことはできないので、別の場所に分ける）
//   請求金額（edi）… reportMoney/{日報のid} = { edi, ym, worker }。管理者だけ読み書き。reports/ の日報には edi を入れない（ルールでも止める）
//                     管理者の画面では読み込んだ日報に edi を足して、今までどおり r.edi で使う
//   月目標 … workerTargets/{作業員名} = { target }。管理者は全部、作業員は自分の分だけ読める。db/main には置かない
//
// ■ 日報ロック
//   請求ステータスが「請求書」になった日報は、作業員は編集・削除できない（画面でもルールでも止める）。
//   ステータスを戻せるのは管理者だけ。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { collection, collectionGroup, doc, documentId, getDocs, onSnapshot, query, where, writeBatch, updateDoc, setDoc } from "firebase/firestore";
import { firestore } from "./firebase";

export const LOCK_STATUS = "請求書";
export const isLocked = r => (r?.billingStatus || "") === LOCK_STATUS;
export const LOCK_MSG = "請求書になった日報は直せません。直すときは管理者に連絡してください";
export const NODATE = "_nodate";
// 日報がある一番古い月（移しかえ前のデータは 2026-05 から）。月の選択肢はここから来月まで
export const FIRST_MONTH = "2026-05";

const pad = n => String(n).padStart(2, "0");

// 日付 → 月（"2026/12/03" や "2026-12-3" → "2026-12"）。読めない日付は "_nodate"
// scripts/migrate-reports/plan.mjs の ymOf と同じ決め方（変えるときは両方直す）
export function ymOf(date) {
  if (!date) return NODATE;
  const p = String(date).replace(/\//g, "-").split("-");
  if (p.length !== 3 || p.some(x => x === "" || isNaN(+x))) return NODATE;
  return `${p[0]}-${pad(+p[1])}`;
}
// 日本時間の今月 "2026-12"
export function curYm(now = new Date()) {
  const j = new Date(now.getTime() + 9 * 3600000);
  return `${j.getUTCFullYear()}-${pad(j.getUTCMonth() + 1)}`;
}
export function addMonths(ym, k) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
export function monthRange(from, to) {
  const out = [];
  for (let ym = from; ym <= to && out.length < 600; ym = addMonths(ym, 1)) out.push(ym);
  return out;
}
// 開いたときに読む月：今月・先月・日付なし
export const initialMonths = () => { const c = curYm(); return [c, addMonths(c, -1), NODATE]; };
// 画面の月の選択肢（"2026/12" の形、新しい順）。FIRST_MONTH〜来月と、読んだ日報にある月
export function monthOptions(rows) {
  const s = new Set(monthRange(FIRST_MONTH, addMonths(curYm(), 1)));
  (rows || []).forEach(r => { const ym = ymOf(r.date); if (ym !== NODATE) s.add(ym); });
  return [...s].sort().reverse().map(ym => ym.replace("-", "/"));
}
// 画面の月（"2026/12" / "2026-12"）→ "2026-12"
export const toYm = m => (m ? String(m).replace("/", "-").slice(0, 7) : "");

// ─── 保存の形 ───────────────────────────────────
// Firestore は undefined を保存できないので消す（配列の中の undefined は null にする）
function clean(v) {
  if (Array.isArray(v)) return v.map(x => (x === undefined ? null : clean(x)));
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined && typeof x !== "function") o[k] = clean(x);
    return o;
  }
  return v;
}
const rowRef = (ym, id) => doc(firestore, "reports", ym, "rows", String(id));

// ─── 同じ現場の目印 ───────────────────────────────
// 日付・現場から「現場の鍵」を作る（"/" はドキュメント名に使えないので置きかえる）
export const siteKey = (date, genba) => `${String(date).replace(/\//g, "-")}__${String(genba).replace(/\//g, "／")}`;
export const markId = (date, genba, worker) => `${siteKey(date, genba)}__${worker}`;
const hasSite = r => !!(r && r.date && r.genba && r.worker && ymOf(r.date) !== NODATE);
const sameSite = (a, b) => a.worker === b.worker && a.date === b.date && a.genba === b.genba;
// 日報 r（新しい形）を書くときの目印。old（前の形）と現場・名前が変わったら、前の目印は
// 同じ現場のほかの自分の日報に付けかえる（なければ消す）
function markOps(r, old, byId) {
  const ops = [];
  if (hasSite(r)) ops.push({ op: "set", path: ["reportCrew", ymOf(r.date), "marks", markId(r.date, r.genba, r.worker)], data: { rowId: r.id, worker: r.worker, date: r.date, genba: r.genba, ym: ymOf(r.date) } });
  if (hasSite(old) && (!r || !sameSite(r, old))) {
    const other = [...(byId?.values() || [])].find(x => x.id !== old.id && sameSite(x, old));
    const path = ["reportCrew", ymOf(old.date), "marks", markId(old.date, old.genba, old.worker)];
    ops.push(other
      ? { op: "set", path, data: { rowId: other.id, worker: other.worker, date: other.date, genba: other.genba, ym: ymOf(other.date) } }
      : { op: "delete", path });
  }
  return ops;
}
// 作業員：自分の日報がある日・現場の日報を全部読む（ほかの人の分も。ルールで許されている分だけ）
export async function fetchSiteRows(date, genba) {
  const ym = ymOf(date);
  if (ym === NODATE || !genba) return [];
  const snap = await getDocs(query(collection(firestore, "reports", ym, "rows"), where("date", "==", date), where("genba", "==", genba)));
  return snap.docs.map(d => ({ ...d.data(), id: d.id, ym }));
}
// 同じ現場に反映で、ほかの人の日報に書いてよい項目か（ルールの SYNC_PROTECTED と同じ考え。ここに無い項目は送らない）
export const SYNC_PROTECTED = ["id", "ym", "worker", "date", "youbi", "startTime", "endTime", "genba", "eigyo", "eigyoList", "sections",
  "yotei", "edi", "memo", "reportStatus", "photoBookStatus", "expressGo", "expressReturn", "expressMid", "hoteifukuri", "futan", "futan2",
  "ake", "billingStatus", "assignedBy", "assignedAt", "addedBy", "addedAt", "order", "coworkers", "sonotaCharges", "extraCharges",
  "workerInRow", "idBefore", "_importSoka"];
export const syncPatchOnly = patch => Object.fromEntries(Object.entries(patch).filter(([k]) => !SYNC_PROTECTED.includes(k)));
const mainRef = () => doc(firestore, "db", "main");

// 書き込みの失敗を画面に出すための通知（MainApp が赤い帯で出す）
const errorListeners = new Set();
export function onSaveError(fn) { errorListeners.add(fn); return () => errorListeners.delete(fn); }
function reportError(err, what) {
  console.error(what, err);
  const denied = err?.code === "permission-denied";
  const text = denied ? `${what}：この日報は直せません（請求書になっているか、権限がありません）` : `${what}：保存できませんでした（${err?.code || err?.message || err}）`;
  errorListeners.forEach(fn => fn(text));
}

// ops: [{op:"set"|"update"|"delete", ym, id, data}]。450件ずつまとめて書く
async function commitOps(ops, what) {
  try {
    for (let i = 0; i < ops.length; i += 450) {
      const b = writeBatch(firestore);
      for (const o of ops.slice(i, i + 450)) {
        const ref = o.path ? doc(firestore, ...o.path) : rowRef(o.ym, o.id);
        if (o.op === "set") b.set(ref, o.data);
        else if (o.op === "update") b.update(ref, o.data);
        else b.delete(ref);
      }
      await b.commit();
    }
    return true;
  } catch (err) {
    reportError(err, what);
    return false;
  }
}

// ─── 読み込み（React のフック） ─────────────────────
// worker: 作業員の名前（作業員の画面）。null なら管理者（全員分）
export function useReportStore(worker) {
  const [buckets, setBuckets] = useState({}); // key（月 or "*"）→ { ready, error, rows: [] }
  const subs = useRef(new Map());
  // 請求金額（管理者の画面だけ）：key（月 or "*" or "id:…"）→ Map(id → edi)
  const [money, setMoney] = useState({});
  const moneyTried = useRef(new Set());
  useEffect(() => { ADMIN_STORE = !worker; }, [worker]);
  const subscribeMoney = useCallback((key, q) => {
    if (worker || subs.current.has("money:" + key)) return;
    const unsub = onSnapshot(q, snap => {
      setMoney(m => ({ ...m, [key]: new Map(snap.docs.map(d => [d.id, d.data().edi])) }));
    }, err => console.error("請求金額の読み込み", key, err));
    subs.current.set("money:" + key, unsub);
  }, [worker]);

  const subscribe = useCallback((key, q) => {
    if (subs.current.has(key)) return;
    setBuckets(b => ({ ...b, [key]: { ready: false, error: "", rows: b[key]?.rows || [] } }));
    const unsub = onSnapshot(q, snap => {
      const rows = snap.docs.filter(inReports).map(d => ({ ...d.data(), id: d.id, ym: d.ref.parent.parent.id }));
      setBuckets(b => ({ ...b, [key]: { ready: true, error: "", rows } }));
    }, err => {
      console.error("日報の読み込み", key, err);
      setBuckets(b => ({ ...b, [key]: { ready: true, error: err?.code || String(err), rows: b[key]?.rows || [] } }));
    });
    subs.current.set(key, unsub);
  }, []);

  const ensureMonths = useCallback(list => {
    for (const ym of list || []) {
      if (!ym) continue;
      const col = collection(firestore, "reports", ym, "rows");
      subscribe(ym, worker ? query(col, where("worker", "==", worker)) : col);
      subscribeMoney(ym, query(collection(firestore, "reportMoney"), where("ym", "==", ym)));
    }
  }, [worker, subscribe, subscribeMoney]);

  // 全部の月：管理者はまとめて1回（コレクショングループ）、作業員は月ごとに自分の分
  const loadAllMonths = useCallback(() => {
    if (worker) ensureMonths([...monthRange(FIRST_MONTH, addMonths(curYm(), 1)), NODATE]);
    else { subscribe("*", collectionGroup(firestore, "rows")); subscribeMoney("*", collection(firestore, "reportMoney")); }
  }, [worker, ensureMonths, subscribe, subscribeMoney]);

  useEffect(() => { ensureMonths(initialMonths()); }, [ensureMonths]);
  // 作業員が日報の日付を別の月に動かすと、請求金額の ym が前の月のままになる（作業員は reportMoney を書けない）。
  // そういう日報は id で直接読む（読むだけ。管理者が次に保存したときに ym が直る）
  useEffect(() => {
    if (worker) return;
    const known = new Set(Object.values(money).flatMap(m => [...m.keys()]));
    const allReady = Object.values(buckets).every(b => b.ready);
    if (!allReady) return;
    const missing = Object.values(buckets).flatMap(b => b.rows).map(r => r.id).filter(id => !known.has(id) && !moneyTried.current.has(id));
    if (!missing.length) return;
    missing.forEach(id => moneyTried.current.add(id));
    for (let i = 0; i < missing.length; i += 30) {
      const chunk = missing.slice(i, i + 30);
      subscribeMoney("id:" + chunk[0], query(collection(firestore, "reportMoney"), where(documentId(), "in", chunk)));
    }
  }, [buckets, money, worker, subscribeMoney]);
  useEffect(() => () => { subs.current.forEach(u => u()); subs.current.clear(); }, []);

  return useMemo(() => {
    const byId = new Map();
    const loaded = new Set();
    let ready = Object.keys(buckets).length > 0, error = "";
    for (const [key, b] of Object.entries(buckets)) {
      if (!b.ready) ready = false;
      if (b.error) error = b.error;
      if (b.ready && !b.error) loaded.add(key);
      for (const r of b.rows) byId.set(r.id, r);
    }
    // 管理者：請求金額を日報に足す（今までどおり r.edi で使えるように）
    if (!worker) {
      const edi = new Map();
      Object.values(money).forEach(m => m.forEach((v, id) => edi.set(id, v)));
      for (const [id, r] of byId) if (edi.has(id)) byId.set(id, { ...r, edi: edi.get(id) });
    }
    // 管理者が全部の月を読んだ後は、どの月を選んでも読み足さなくてよい
    const allLoaded = loaded.has("*");
    const rows = [...byId.values()];
    return { rows, byId, loaded, allLoaded, ready, error, ensureMonths, loadAllMonths, worker };
  }, [buckets, money, ensureMonths, loadAllMonths, worker]);
}
// 管理者の画面のときだけ請求金額（reportMoney）を書く・消す
let ADMIN_STORE = false;
// コレクショングループ "rows" のうち reports/{ym}/rows にあるものだけ使う
const inReports = d => d.ref.parent.parent?.parent?.id === "reports";

// 作業員ごとの配列 { 名前: [日報...] }（今までの db.rows と同じ形）。並びは order → 足した時刻 → id
export function groupRows(rows) {
  const out = {};
  for (const r of rows) (out[r.worker] ||= []).push(r);
  const key = r => (typeof r.order === "number" ? r.order : Number.MAX_SAFE_INTEGER);
  for (const list of Object.values(out)) {
    list.sort((a, b) => key(a) - key(b) || (a.addedAt || a.assignedAt || 0) - (b.addedAt || b.assignedAt || 0) || String(a.id).localeCompare(String(b.id)));
  }
  return out;
}

// 画面で使う：MainApp が値を入れる
export const ReportsContext = createContext(null);
export const useReports = () => useContext(ReportsContext);

// ─── 書き込み（変えたものだけ） ─────────────────────
// 日報を保存する（新規・更新）。日付が別の月に変わったら、前の月の分を消して新しい月に書く（同じまとめ書き込みで）
//   byId … 今読んでいる日報（前の月を知るため）
export function putRows(rows, byId, what = "日報の保存") {
  const ops = [];
  let seq = 0;
  for (const r0 of rows) {
    if (!r0 || !r0.id) continue;
    const old = byId?.get(r0.id);
    const r = { ...r0 };
    if (!old && typeof r0.order !== "number") r.order = Date.now() + seq++;
    const ym = ymOf(r.date);
    const oldYm = old?.ym || r0.ym;
    r.ym = ym;
    delete r.edi; // 請求金額は日報に入れない（reportMoney に分ける）
    ops.push({ op: "set", ym, id: r.id, data: clean(r) });
    if (ADMIN_STORE && "edi" in r0) {
      const v = r0.edi === undefined || r0.edi === null ? "" : String(r0.edi);
      if (v !== "") ops.push({ op: "set", path: ["reportMoney", String(r.id)], data: { edi: v, ym, worker: r.worker || "" } });
      else if (old && old.edi) ops.push({ op: "delete", path: ["reportMoney", String(r.id)] });
    }
    if (oldYm && oldYm !== ym) ops.push({ op: "delete", ym: oldYm, id: r.id });
    ops.push(...markOps(r, old, byId));
  }
  return ops.length ? commitOps(ops, what) : Promise.resolve(true);
}
// 新しく足す日報（複製・取り込みなど）。order は今の時刻で振り直す
export function addRows(rows, byId, what = "日報の追加") {
  const base = Date.now();
  return putRows(rows.map((r, i) => ({ ...r, order: base + i })), byId, what);
}
export function deleteRows(ids, byId, what = "日報の削除") {
  const ops = [];
  for (const id of ids) {
    const r = byId?.get(id);
    if (r) {
      ops.push({ op: "delete", ym: r.ym || ymOf(r.date), id });
      ops.push(...markOps(null, r, byId));
      if (ADMIN_STORE) ops.push({ op: "delete", path: ["reportMoney", String(id)] });
    }
  }
  return ops.length ? commitOps(ops, what) : Promise.resolve(true);
}
// 一部の項目だけ書き換える（同じ現場に反映 など）。ほかの項目は触らない
export function patchRows(ids, patch, byId, what = "日報の反映") {
  const data = clean(patch);
  const ops = [];
  for (const id of ids) {
    const r = byId?.get(id);
    if (r) ops.push({ op: "update", ym: r.ym || ymOf(r.date), id, data });
  }
  return ops.length ? commitOps(ops, what) : Promise.resolve(true);
}
// 並び替え：並べた日報に、今の order の値を小さい順に振り直す（変わったものだけ書く）
//   作業員はロック中の日報の並びは変えない（ロック中の日報は今の位置のまま）
export function reorderRows(newOrder, byId, { skipLocked = false } = {}) {
  const movable = newOrder.filter(r => !(skipLocked && isLocked(r)));
  const orders = movable.map(r => (typeof r.order === "number" ? r.order : Date.now())).sort((a, b) => a - b);
  for (let i = 1; i < orders.length; i++) if (orders[i] <= orders[i - 1]) orders[i] = orders[i - 1] + 0.001;
  const ops = [];
  movable.forEach((r, i) => {
    if (r.order === orders[i]) return;
    const cur = byId?.get(r.id);
    if (cur) ops.push({ op: "update", ym: cur.ym || ymOf(cur.date), id: r.id, data: { order: orders[i] } });
  });
  return ops.length ? commitOps(ops, "並び替え") : Promise.resolve(true);
}

// db/main（設定）は変えた項目だけ書く。rows は書かない。db/main が無いときは作らない（updateDoc は無いと失敗する）
export async function saveSettings(next, prev) {
  const changed = {};
  for (const k of Object.keys(next || {})) {
    if (k === "rows" || k === "workerTargets") continue; // 日報・月目標は db/main に書かない（別の場所）
    if (next[k] !== prev?.[k] && next[k] !== undefined) changed[k] = clean(next[k]);
  }
  if (!Object.keys(changed).length) return true;
  try {
    await updateDoc(mainRef(), changed);
    return true;
  } catch (err) {
    reportError(err, "設定の保存");
    return false;
  }
}

// ─── バックアップ（全部読む） ─────────────────────
// 管理者：全部の日報を読んで、今までのバックアップと同じ形 { ...設定, rows: {名前: [...]} } にする
export async function readAllReports() {
  const [snap, msnap] = await Promise.all([getDocs(collectionGroup(firestore, "rows")), getDocs(collection(firestore, "reportMoney"))]);
  const edi = new Map(msnap.docs.map(d => [d.id, d.data().edi]));
  return snap.docs.filter(inReports).map(d => {
    const r = { ...d.data(), id: d.id, ym: d.ref.parent.parent.id };
    return edi.has(d.id) ? { ...r, edi: edi.get(d.id) } : r;
  });
}

// バックアップから戻す：バックアップの日報を全部書き、バックアップに無い日報は消す（今までの「上書き」と同じ意味）
//   current … readAllReports() の結果。設定は変えた項目だけ書く
export function planRestore(backupRows, current) {
  const want = new Map();
  for (const [w, list] of Object.entries(backupRows || {})) {
    (list || []).forEach((r, i) => { if (r && r.id) want.set(String(r.id), { ...r, id: String(r.id), worker: w, order: typeof r.order === "number" ? r.order : i }); });
  }
  const cur = new Map(current.map(r => [r.id, r]));
  const writes = [], deletes = [];
  for (const [id, r] of want) {
    const c = cur.get(id);
    const ym = ymOf(r.date);
    const { edi, ...rest } = r;
    const data = clean({ ...rest, ym });
    const { edi: cEdi, ...cRest } = c || {};
    if (!c || c.ym !== ym || JSON.stringify(sortKeys(cRest)) !== JSON.stringify(sortKeys(data))) writes.push({ op: "set", ym, id, data });
    const v = edi === undefined || edi === null ? "" : String(edi);
    if (v !== "" && v !== String(cEdi ?? "")) writes.push({ op: "set", path: ["reportMoney", id], data: { edi: v, ym, worker: r.worker } });
    else if (v === "" && cEdi) deletes.push({ op: "delete", path: ["reportMoney", id] });
    if (c && c.ym !== ym) deletes.push({ op: "delete", ym: c.ym, id });
    if (hasSite(r)) writes.push({ op: "set", path: ["reportCrew", ym, "marks", markId(r.date, r.genba, r.worker)], data: { rowId: id, worker: r.worker, date: r.date, genba: r.genba, ym } });
  }
  for (const c of current) if (!want.has(c.id)) { deletes.push({ op: "delete", ym: c.ym, id: c.id }); if (c.edi) deletes.push({ op: "delete", path: ["reportMoney", c.id] }); }
  return { writes, deletes };
}
export const commitRestore = plan => commitOps([...plan.writes, ...plan.deletes], "バックアップから戻す");
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]));
  return v;
}

// 前の月（日付なしは日付なしのまま）
export const prevYm = ym => (ym === NODATE || !ym ? NODATE : addMonths(ym, -1));
// 管理者：指定した月の日報を1回だけ読む（取り込みの重なり確認用）
export async function loadMonthsOnce(yms) {
  const out = [];
  for (const ym of [...new Set(yms)]) {
    const snap = await getDocs(collection(firestore, "reports", ym, "rows"));
    snap.docs.forEach(d => out.push({ ...d.data(), id: d.id, ym }));
  }
  return out;
}

// ─── 月目標（workerTargets/{作業員名} = { target }） ─────────────
// 管理者：全員分を { 名前: 目標 } で。作業員：自分の分だけ
export function useWorkerTargets(isAdminView, name) {
  const [targets, setTargets] = useState({});
  useEffect(() => {
    if (isAdminView) {
      return onSnapshot(collection(firestore, "workerTargets"),
        snap => setTargets(Object.fromEntries(snap.docs.map(d => [d.id, d.data().target ?? ""]))),
        err => console.error("月目標の読み込み", err));
    }
    if (!name) return undefined;
    return onSnapshot(doc(firestore, "workerTargets", name),
      snap => setTargets(snap.exists() ? { [name]: snap.data().target ?? "" } : {}),
      err => console.error("月目標の読み込み", err));
  }, [isAdminView, name]);
  return targets;
}
// 管理者が月目標を変えたとき：変わった人の分だけ書く
export async function saveWorkerTargets(next, prev) {
  try {
    for (const [w, v] of Object.entries(next || {})) {
      if ((prev || {})[w] === v) continue;
      await setDoc(doc(firestore, "workerTargets", w), { target: v ?? "" });
    }
    return true;
  } catch (err) {
    reportError(err, "月目標の保存");
    return false;
  }
}
