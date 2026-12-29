// 打刻の位置（緯度・経度）→「区・市」。出退勤タブで使う（管理者は全員分、作業員は自分の分だけ）
//
// ・変換は国土地理院の逆ジオコーダ（APIキーなし・無料）。送るのは緯度・経度だけ（名前・日時は送らない）
//   公式には「主に地理院地図からの利用を想定。長く提供できるとは限らない」もの。実際に止まることがある
// ・変換できたら attendanceGeo/{記録id} の inPlace / outPlace に保存して、次からはそれを出す（聞かない）
//   保存するのは管理者の画面だけ。作業員の画面では、まだ保存されていない分をその場で変換して出すだけ（canSave が false）
// ・止まっていて変換できなかったら「取得待ち」。一覧を開いたとき（月を変えたときも）にもう一度ためす
// ・返ってくる市区町村コードを muniNames.json（地理院地図の muni.js から作った表）で名前にする
import { useEffect, useRef, useState } from "react";
import { savePlace } from "./attendanceData";

const API = "https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress";
const PARALLEL = 2;       // 同時に聞く数（相手のサーバーに負担をかけない）
const MAX_FAILS = 3;      // 続けてこの回数失敗したら、待っている分もあきらめる

export const hasGeo = g => !!g && Number.isFinite(g.lat) && Number.isFinite(g.lng);
const keyOf = g => `${g.lat.toFixed(4)},${g.lng.toFixed(4)}`; // 約10mに丸める。同じ場所は1回だけ聞く

const known = new Map();   // key → { pref, city, keep }。keep: 保存してよい（市区町村の名前が分かった）
const failed = new Set();  // 変換できなかった key。次に一覧を開くまで聞き直さない
const waiting = new Map(); // key → Promise（同じ場所を二重に聞かない）
const queue = [];
let running = 0, fails = 0;

async function ask(key) {
  const [lat, lon] = key.split(",");
  const [res, table] = await Promise.all([
    fetch(`${API}?lat=${lat}&lon=${lon}`, { signal: AbortSignal.timeout(5000), referrerPolicy: "no-referrer" }),
    import("./muniNames.json").then(m => m.default),
  ]);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const code = Number((await res.json())?.results?.muniCd) || 0;
  // 海の上など市区町村がない所と、表にない番号は、画面に出すだけで保存しない（後で正しく変換できるかもしれないため）
  if (!table[code]) return { pref: "", city: code ? `不明（${code}）` : "市区町村の外", keep: false };
  return { pref: table[code][0], city: table[code][1], keep: true };
}
function pump() {
  while (running < PARALLEL && queue.length) {
    const { key, resolve, reject } = queue.shift();
    if (fails >= MAX_FAILS) { reject(new Error("区・市の変換サービスにつながりません")); continue; }
    running++;
    ask(key).then(p => { fails = 0; resolve(p); }, e => { fails++; reject(e); }).finally(() => { running--; pump(); });
  }
  if (!running && !queue.length) fails = 0;
}
// 変換を始める。結果は known か failed に入る
function lookup(key) {
  if (!waiting.has(key)) {
    waiting.set(key, new Promise((resolve, reject) => { queue.push({ key, resolve, reject }); })
      .then(p => { known.set(key, p); }, e => { failed.add(key); console.warn("区・市を変換できませんでした", e); })
      .finally(() => waiting.delete(key)));
    pump();
  }
  return waiting.get(key);
}

// spots: [{ id, side:"in"|"out", geo, saved:{pref,city}|null, canSave }]  view: 開いている一覧（月）
// 戻り値: spot を渡すと { pref, city } / { loading } / { pending }（取得待ち）を返す関数
export function usePlaces(spots, view) {
  const [, redraw] = useState(0);
  const tried = useRef(new Set()); // この一覧で保存をためした spot（失敗しても繰り返し書かない）
  const need = spots.filter(s => hasGeo(s.geo) && !s.saved);
  const keys = [...new Set(need.map(s => keyOf(s.geo)))].sort().join("|");

  // 一覧を開いた・月を変えたときは、前に変換できなかった場所をもう一度ためす
  useEffect(() => { failed.clear(); tried.current.clear(); }, [view]);
  useEffect(() => {
    if (!keys) return;
    let alive = true;
    keys.split("|").filter(k => !known.has(k) && !failed.has(k)).forEach(k => lookup(k).then(() => { if (alive) redraw(n => n + 1); }));
    return () => { alive = false; };
  }, [keys, view]);
  // 変換できたものを保存する（位置が attendanceGeo にある記録だけ。区・市の項目を足すだけで、ほかは変えない）
  useEffect(() => {
    for (const s of need) {
      const p = known.get(keyOf(s.geo)), k = s.id + s.side;
      if (!s.canSave || !p?.keep || tried.current.has(k)) continue;
      tried.current.add(k);
      savePlace(s.id, s.side, { pref: p.pref, city: p.city }).catch(e => console.error("区・市を保存できませんでした", e));
    }
  });
  return s => s.saved || known.get(keyOf(s.geo)) || (failed.has(keyOf(s.geo)) ? { pending: true } : { loading: true });
}
