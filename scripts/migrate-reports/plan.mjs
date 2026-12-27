// db/main のデータ → reports/{yyyy-mm}/rows/{id} に書く予定（純関数。Firestore には触らない）
//   rows は { 作業員名: [日報, ...] } の形。日報の date は "2026/12/23" または "2026-12-23"
//   日付のない日報は reports/_nodate/rows/{id} に入れる（消さない）
//   アプリ側（src/reportsData.js）と同じ形：{ ...日報, id, worker, ym, order }（請求金額 edi は入れない）
//   請求金額は reportMoney/{id} = { edi, ym, worker }、月目標は workerTargets/{名前} = { target } に分ける（作業員に見せないため）
export function planMigration(data) {
  const docs = [];
  const money = [];
  const problems = [];
  const notices = [];
  const seen = new Map();
  const rows = (data && data.rows) || {};
  for (const [worker, list] of Object.entries(rows)) {
    if (!Array.isArray(list)) { problems.push(`rows["${worker}"] が配列ではありません`); continue; }
    list.forEach((r, i) => {
      if (!r || typeof r !== "object") { problems.push(`rows["${worker}"][${i}] が日報の形ではありません`); return; }
      if (!r.id) { problems.push(`rows["${worker}"][${i}] に id がありません（${r.date || "日付なし"} ${r.genba || ""}）`); return; }
      const id = String(r.id);
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) { problems.push(`id "${id}" はドキュメント名に使えない文字があります（${worker} ${r.date || ""}）`); return; }
      // 同じ id が別の作業員にもある（前の版で複製したときに id が同じままだったもの。中身は別の日報）
      //   2件目以降は id に「-2」「-3」…を付けて別の日報として残す（元の id は idBefore に残す）
      let id2 = id;
      if (seen.has(id)) {
        let n = 2;
        while (seen.has(`${id}-${n}`)) n++;
        id2 = `${id}-${n}`;
        notices.push(`id "${id}" が2件あるので、${worker} の分（${r.date || "日付なし"} ${r.genba || ""}）を "${id2}" にします（${seen.get(id)} の分はそのまま）`);
      }
      seen.set(id2, worker);
      const ym = ymOf(r.date) || "_nodate";
      // worker は今のデータではキー（rows["名前"]）が正しい。row.worker が違っていてもキーの方に合わせ、元の値は残す
      const out = { ...r, id: id2, worker, ym, order: i };
      if (id2 !== id) out.idBefore = id;
      if (r.worker !== undefined && r.worker !== worker) out.workerInRow = r.worker;
      delete out.edi;
      if (r.edi !== undefined && r.edi !== null && String(r.edi) !== "") money.push({ path: `reportMoney/${id2}`, id: id2, data: { edi: String(r.edi), ym, worker } });
      const size = Buffer.byteLength(JSON.stringify(out));
      if (size > 900 * 1024) problems.push(`id "${id2}" が大きすぎます（${Math.round(size / 1024)}KB）`);
      docs.push({ path: `reports/${ym}/rows/${id2}`, id: id2, ym, data: out });
    });
  }
  const byMonth = {};
  docs.forEach(d => { byMonth[d.ym] = (byMonth[d.ym] || 0) + 1; });
  const months = Object.keys(byMonth).sort().map(ym => ({ ym, count: byMonth[ym] }));
  const targets = Object.entries((data && data.workerTargets) || {}).map(([name, v]) => {
    if (!name || name.includes("/")) { problems.push(`月目標の名前 "${name}" はドキュメント名に使えません`); return null; }
    return { path: `workerTargets/${name}`, name, data: { target: v ?? "" } };
  }).filter(Boolean);
  return { total: docs.length, months, docs, problems, notices, marks: planMarks(docs.map(d => d.data)), money, targets };
}

// 戻すとき用：reports/ ＋ reportMoney/ ＋ workerTargets/ → 前の版の db/main の形 { rows: { 名前: [日報...] }, workerTargets: { 名前: 目標 } }
//   planMigration の逆。並びは order → 足した時刻 → id（アプリの groupRows と同じ）。ym・order は外し、請求金額を edi に戻す
//   reports: [{ id, data }]、money: Map(id → edi)、targets: Map(名前 → 目標)
export function planToMain(reports, money, targets) {
  const rows = {};
  const key = r => (typeof r.order === "number" ? r.order : Number.MAX_SAFE_INTEGER);
  for (const { id, data } of reports) {
    const r = { ...data, id };
    const w = r.worker || "その他";
    delete r.ym; delete r.order;
    if (r.workerInRow !== undefined) { r.worker = r.workerInRow; delete r.workerInRow; }
    r.edi = money.has(id) ? money.get(id) : ""; // 前の版の日報は請求金額がなくても edi: "" を持っている
    (rows[w] ||= []).push({ r, o: data });
  }
  const out = {};
  for (const [w, list] of Object.entries(rows)) {
    list.sort((a, b) => key(a.o) - key(b.o) || (a.o.addedAt || a.o.assignedAt || 0) - (b.o.addedAt || b.o.assignedAt || 0) || String(a.r.id).localeCompare(String(b.r.id)));
    out[w] = list.map(x => x.r);
  }
  return { rows: out, workerTargets: Object.fromEntries(targets), total: reports.length };
}

// 同じ現場の目印 reportCrew/{ym}/marks/{日付__現場__名前} = { rowId, worker, date, genba, ym }
//   src/reportsData.js の siteKey / markId、firestore.rules の siteKey と同じ決め方（変えるときは3つとも直す）
export const siteKey = (date, genba) => `${String(date).replace(/\//g, "-")}__${String(genba).replace(/\//g, "／")}`;
export const markId = (date, genba, worker) => `${siteKey(date, genba)}__${worker}`;
export function planMarks(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!r.date || !r.genba || !r.worker) continue;
    const ym = ymOf(r.date);
    if (!ym) continue;
    const path = `reportCrew/${ym}/marks/${markId(r.date, r.genba, r.worker)}`;
    if (!out.has(path)) out.set(path, { path, data: { rowId: r.id, worker: r.worker, date: r.date, genba: r.genba, ym } });
  }
  return [...out.values()];
}

// src/reportsData.js の ymOf と同じ決め方（読めない日付は ""。呼ぶ側で "_nodate" にする）
export function ymOf(date) {
  if (!date) return "";
  const p = String(date).replace(/\//g, "-").split("-");
  if (p.length !== 3 || p.some(x => x === "" || isNaN(+x))) return "";
  return `${p[0]}-${String(+p[1]).padStart(2, "0")}`;
}

// 比べるときに項目の順番の違いを無視する
export function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]));
  return v;
}
