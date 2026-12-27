// 日報（db/main の rows）を月ごとのコレクション reports/{yyyy-mm}/rows/{id} に移すスクリプト
//
// ※本番で動かすのは、りょうの OK をもらってから。手順は docs/tonight-plan.md
//
// 準備（このフォルダで1回だけ）:
//   npm install
//   サービスアカウントの鍵（Firebaseコンソール → プロジェクトの設定 → サービスアカウント → 新しい秘密鍵を生成）を
//   このフォルダの外（例：ダウンロード）に置いて、そのパスを GOOGLE_APPLICATION_CREDENTIALS に入れる。鍵は絶対に git に入れない。
//   使い終わったら鍵は消して、Google Cloud コンソールで鍵も削除する。
//
// コマンド（読むだけのものは何度動かしてもよい）:
//   node migrate.mjs backup                    … 読むだけ。db/main と reports/ を丸ごと backups/ に JSON で保存して、サイズと件数を出す
//   node migrate.mjs plan [--file x.json]      … 読むだけ。移す予定（月ごとの件数・問題）を出す。--file ならバックアップファイルから（鍵なしで動く）
//   node migrate.mjs apply --yes               … reports/ に書き、同じ現場の目印（reportCrew/）・請求金額（reportMoney/）・月目標（workerTargets/）も作る。
//                                                db/main は変えない。同じ id の日報がもうあれば止まる（上書きしない）
//   node migrate.mjs verify [--file x.json]    … 読むだけ。db/main（か --file）と reports/ が1件ずつ同じか確かめる
//   node migrate.mjs gate [番号] [--yes]        … 番号なし：attendance/_app の requiredVersion を見るだけ。番号と --yes：その番号にする
//                                                （古いアプリを止める。新しいアプリは APP_VERSION=2）
//   node migrate.mjs crew [--yes]              … 同じ現場の目印（reportCrew/）を reports/ から作り直す。--yes なしは数を比べるだけ
//   node migrate.mjs cleanup --yes             … verify が全部一致したときだけ、db/main から rows と workerTargets を消す（先に backups/ に保存する）
//   node migrate.mjs restore-main <file> --yes … 戻すとき用。バックアップファイルの rows（請求金額入り）と workerTargets を db/main に書き戻す（reports/ などは消さない）
//
// エミュレーターで試すとき: FIRESTORE_EMULATOR_HOST=127.0.0.1:8181 GCLOUD_PROJECT=demo-wakou node migrate.mjs ...
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planMigration, planMarks, sortKeys } from "./plan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd = args[0];
const yes = args.includes("--yes");
const fileArg = (() => { const i = args.indexOf("--file"); return i >= 0 ? args[i + 1] : null; })();
const PROJECT = process.env.GCLOUD_PROJECT || "wakou-genba";
const EMU = process.env.FIRESTORE_EMULATOR_HOST;

// plan --file はネットにつながない（鍵もいらない）
if (cmd === "plan" && fileArg) {
  const data = readFile(fileArg);
  printPlan(planMigration(data), data);
  process.exit(0);
}

const { initializeApp, applicationDefault } = await import("firebase-admin/app");
const { getFirestore, FieldValue } = await import("firebase-admin/firestore");
initializeApp(EMU ? { projectId: PROJECT } : { credential: applicationDefault(), projectId: PROJECT });
const fdb = getFirestore();
console.log(`相手: ${EMU ? `エミュレーター（${EMU} / ${PROJECT}）` : `本番 Firestore（${PROJECT}）`}`);

async function readMain() {
  const snap = await fdb.doc("db/main").get();
  if (!snap.exists) throw new Error("db/main が読めません（exists=false）。何もせず止めます");
  return { snap, data: snap.data(), readTime: snap.readTime.toDate().toISOString() };
}
async function readReports() {
  const snap = await fdb.collectionGroup("rows").get();
  return snap.docs
    .filter(d => d.ref.parent.parent?.parent?.id === "reports")
    .map(d => ({ id: d.id, ym: d.ref.parent.parent.id, data: d.data() }));
}
function saveBackup(name, obj) {
  const dir = path.join(here, "backups");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(obj));
  return file;
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

// db/main（か --file）と reports/ を1件ずつ比べる
async function compare(data) {
  const p = planMigration(data);
  const got = await readReports();
  const gotMap = new Map(got.map(d => [d.id, d]));
  let ng = 0;
  for (const m of p.months) {
    const want = p.docs.filter(d => d.ym === m.ym);
    const inMonth = got.filter(d => d.ym === m.ym);
    const missing = want.filter(d => !gotMap.has(d.id) || gotMap.get(d.id).ym !== m.ym);
    const diff = want.filter(d => gotMap.get(d.id)?.ym === m.ym && JSON.stringify(sortKeys(gotMap.get(d.id).data)) !== JSON.stringify(sortKeys(d.data)));
    const ok = !missing.length && !diff.length && inMonth.length === want.length;
    if (!ok) ng++;
    console.log(`${ok ? "OK" : "NG"} ${m.ym}: 元 ${want.length} 件 / reports ${inMonth.length} 件` + (missing.length ? ` 足りない ${missing.length}` : "") + (diff.length ? ` 中身違い ${diff.length}（例: ${diff.slice(0, 3).map(d => d.id).join(", ")}）` : ""));
  }
  const wantIds = new Set(p.docs.map(d => d.id));
  const extra = got.filter(d => !wantIds.has(d.id));
  if (extra.length) { ng++; console.log(`NG reports にだけある日報 ${extra.length} 件（例: ${extra.slice(0, 5).map(d => `${d.ym}/${d.id}`).join(", ")}）`); }
  const markNg = await compareMarks(got.map(d => ({ ...d.data, id: d.id })));
  if (markNg) ng++;
  if (await compareDocs("請求金額", "reportMoney", p.money)) ng++;
  if (data.workerTargets !== undefined && await compareDocs("月目標", "workerTargets", p.targets)) ng++;
  if (got.some(d => "edi" in d.data)) { ng++; console.log("NG reports の日報に請求金額（edi）が入っています"); }
  console.log(ng ? `⚠ 不一致があります（${ng}）` : `全部一致しました（${p.total} 件）`);
  return { ok: ng === 0 && p.problems.length === 0, plan: p };
}

if (cmd === "backup") {
  const { data, readTime } = await readMain();
  const reports = await readReports();
  const extra = { reportMoney: (await fdb.collection("reportMoney").get()).docs.map(d => ({ id: d.id, ...d.data() })), workerTargets: (await fdb.collection("workerTargets").get()).docs.map(d => ({ id: d.id, ...d.data() })) };
  saveBackup(`split_${readTime.replace(/[:.]/g, "-")}.json`, extra);
  const file = saveBackup(`db-main_${readTime.replace(/[:.]/g, "-")}.json`, data);
  const file2 = saveBackup(`reports_${readTime.replace(/[:.]/g, "-")}.json`, reports);
  const json = JSON.stringify(data);
  const p = planMigration(data);
  console.log(`保存しました: ${file}`);
  console.log(`保存しました: ${file2}（reports/ にある日報 ${reports.length} 件）`);
  console.log(`db/main のサイズ: 約 ${(Buffer.byteLength(json) / 1024).toFixed(0)} KB（Firestore の上限は 1024 KB）`);
  console.log(`db/main の日報: ${p.total} 件 / ${p.months.length} か月分`);
  for (const [k, v] of Object.entries(sizes(data))) console.log(`  ${k}: 約 ${v} KB`);
} else if (cmd === "plan" || cmd === "apply") {
  const { data } = await readMain();
  const p = planMigration(data);
  printPlan(p, data);
  if (cmd === "plan") process.exit(0);
  if (!yes) { console.log("書き込むときは --yes を付けてね"); process.exit(1); }
  if (p.problems.length) { console.log("問題があるので書き込みません"); process.exit(1); }
  if (!p.total) { console.log("db/main に日報がないので何もしません（もう移しかえ済み？）"); process.exit(1); }
  let n = 0;
  for (let i = 0; i < p.docs.length; i += 400) {
    const batch = fdb.batch();
    for (const d of p.docs.slice(i, i + 400)) batch.create(fdb.doc(d.path), d.data); // create … 既にあれば失敗する（上書きしない）
    await batch.commit();
    n += Math.min(400, p.docs.length - i);
    console.log(`  ${n} / ${p.docs.length}`);
  }
  console.log(`同じ現場の目印 ${p.marks.length} 件を書きます`);
  await writeMarks(p.marks);
  console.log(`請求金額 ${p.money.length} 件・月目標 ${p.targets.length} 人分を書きます`);
  await writeMarks(p.money);
  await writeMarks(p.targets);
  console.log("完了。次は node migrate.mjs verify");
} else if (cmd === "verify") {
  const data = fileArg ? readFile(fileArg) : (await readMain()).data;
  if (fileArg) console.log(`元: ${fileArg}`);
  const { ok } = await compare(data);
  process.exit(ok ? 0 : 1);
} else if (cmd === "gate") {
  const ref = fdb.doc("attendance/_app");
  const cur = (await ref.get()).data()?.requiredVersion;
  console.log(`今の requiredVersion: ${cur ?? "（なし）"}`);
  const n = Number(args[1]);
  if (!args[1] || isNaN(n)) process.exit(0);
  if (!yes) { console.log(`${n} にするときは --yes を付けてね`); process.exit(1); }
  await ref.set({ requiredVersion: n }, { merge: true });
  console.log(`requiredVersion を ${n} にしました（APP_VERSION が ${n} より小さいアプリは「更新してください」で止まる）`);
} else if (cmd === "crew") {
  const rows = (await readReports()).map(d => ({ ...d.data, id: d.id }));
  const ng = await compareMarks(rows);
  if (!ng) process.exit(0);
  if (!yes) { console.log("作り直すときは --yes を付けてね"); process.exit(1); }
  const want = planMarks(rows);
  const wantPaths = new Set(want.map(x => x.path));
  const have = await fdb.collectionGroup("marks").get();
  const stale = have.docs.filter(d => d.ref.parent.parent?.parent?.id === "reportCrew" && !wantPaths.has(d.ref.path));
  await writeMarks(want);
  for (let i = 0; i < stale.length; i += 400) { const b = fdb.batch(); stale.slice(i, i + 400).forEach(d => b.delete(d.ref)); await b.commit(); }
  console.log(`目印を ${want.length} 件書き、いらない目印 ${stale.length} 件を消しました`);
} else if (cmd === "cleanup") {
  const { snap, data } = await readMain();
  if (!data.rows && data.workerTargets === undefined) { console.log("db/main に rows も workerTargets もありません。何もしません"); process.exit(0); }
  const { ok, plan } = await compare(data);
  if (!ok) { console.log("一致していないので消しません"); process.exit(1); }
  if (!yes) { console.log(`db/main から rows（${plan.total} 件）と workerTargets を消すときは --yes を付けてね`); process.exit(1); }
  const file = saveBackup(`db-main_before-cleanup_${stamp()}.json`, data);
  console.log(`消す前の db/main を保存しました: ${file}`);
  // 読んだ後に誰かが db/main を書いていたら失敗させる（lastUpdateTime）
  await fdb.doc("db/main").update({ rows: FieldValue.delete(), workerTargets: FieldValue.delete() }, { lastUpdateTime: snap.updateTime });
  const after = (await fdb.doc("db/main").get()).data();
  console.log(`db/main から rows と workerTargets を消しました。残りのサイズ: 約 ${(Buffer.byteLength(JSON.stringify(after)) / 1024).toFixed(0)} KB`);
} else if (cmd === "restore-main") {
  const file = args[1];
  if (!file || file.startsWith("--")) { console.log("node migrate.mjs restore-main <バックアップファイル> --yes"); process.exit(1); }
  const data = readFile(file);
  if (!data.rows || typeof data.rows !== "object") { console.log("このファイルには rows がありません"); process.exit(1); }
  const p = planMigration(data);
  console.log(`${file} の日報 ${p.total} 件を db/main の rows に書き戻します（ほかの設定は変えません。reports/ は消しません）`);
  const { data: cur } = await readMain();
  if (cur.rows) console.log("⚠ db/main にはもう rows があります。上書きします");
  if (!yes) { console.log("書き戻すときは --yes を付けてね"); process.exit(1); }
  saveBackup(`db-main_before-restore_${stamp()}.json`, cur);
  await fdb.doc("db/main").update(data.workerTargets ? { rows: data.rows, workerTargets: data.workerTargets } : { rows: data.rows });
  console.log("書き戻しました。前のアプリ（APP_VERSION 1）に戻すときは docs/tonight-plan.md の「戻し方」を見てね");
} else {
  console.log("node migrate.mjs backup | plan [--file x.json] | apply --yes | verify [--file x.json] | gate [番号] [--yes] | cleanup --yes | restore-main <file> --yes");
}

// コレクションの中身が、予定（want: [{path, data}]）と同じか
async function compareDocs(label, col, want) {
  const have = new Map((await fdb.collection(col).get()).docs.map(d => [`${col}/${d.id}`, d.data()]));
  const missing = want.filter(x => !have.has(x.path));
  const diff = want.filter(x => have.has(x.path) && JSON.stringify(sortKeys(have.get(x.path))) !== JSON.stringify(sortKeys(x.data)));
  const wantPaths = new Set(want.map(x => x.path));
  const extra = [...have.keys()].filter(k => !wantPaths.has(k));
  const ok = !missing.length && !diff.length && !extra.length;
  console.log(`${ok ? "OK" : "NG"} ${label}: 元 ${want.length} 件 / ある ${have.size} 件` + (missing.length ? ` 足りない ${missing.length}` : "") + (diff.length ? ` 中身違い ${diff.length}` : "") + (extra.length ? ` 余分 ${extra.length}` : ""));
  return ok ? 0 : 1;
}
async function writeMarks(marks) {
  for (let i = 0; i < marks.length; i += 400) {
    const b = fdb.batch();
    marks.slice(i, i + 400).forEach(x => b.set(fdb.doc(x.path), x.data));
    await b.commit();
  }
}
// 目印が、reports/ の日報から作ったものと同じか（足りない・違う・いらないの数）
async function compareMarks(rows) {
  const want = planMarks(rows);
  const have = await fdb.collectionGroup("marks").get();
  const haveMap = new Map(have.docs.filter(d => d.ref.parent.parent?.parent?.id === "reportCrew").map(d => [d.ref.path, d.data()]));
  const rowById = new Map(rows.map(r => [r.id, r]));
  const missing = want.filter(x => !haveMap.has(x.path));
  // 目印が指す日報が、同じ人・同じ日・同じ現場でなければ「違う」
  const bad = [...haveMap.entries()].filter(([, d]) => { const r = rowById.get(d.rowId); return !r || r.worker !== d.worker || r.date !== d.date || r.genba !== d.genba; });
  const ok = !missing.length && !bad.length;
  console.log(`${ok ? "OK" : "NG"} 同じ現場の目印: あるべき ${want.length} 件 / ある ${haveMap.size} 件` + (missing.length ? ` 足りない ${missing.length}` : "") + (bad.length ? ` 違う ${bad.length}` : ""));
  return ok ? 0 : 1;
}
function readFile(f) {
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  return j.rows ? j : (j.db || j.main || j);
}
function printPlan(p, data) {
  const kb = Buffer.byteLength(JSON.stringify(data)) / 1024;
  console.log(`db/main のサイズ: 約 ${kb.toFixed(0)} KB（上限 1024 KB）。うち日報 約 ${(Buffer.byteLength(JSON.stringify(data.rows || {})) / 1024).toFixed(0)} KB`);
  console.log(`日報 ${p.total} 件 → ${p.months.length} か月に分けます`);
  for (const m of p.months) console.log(`  ${m.ym}: ${m.count} 件`);
  const byWorker = {};
  p.docs.forEach(d => { byWorker[d.data.worker] = (byWorker[d.data.worker] || 0) + 1; });
  console.log("  作業員ごと: " + Object.entries(byWorker).map(([w, n]) => `${w} ${n}`).join(" / "));
  console.log(`  請求書（ロックされる日報）: ${p.docs.filter(d => d.data.billingStatus === "請求書").length} 件`);
  console.log(`  同じ現場の目印: ${p.marks.length} 件`);
  console.log(`  請求金額（reportMoney に分ける）: ${p.money.length} 件 / 月目標（workerTargets に分ける）: ${p.targets.length} 人分`);
  if (p.notices.length) { console.log("ℹ 直して移すもの:"); p.notices.forEach(x => console.log("  " + x)); }
  if (p.problems.length) { console.log("⚠ 先に直すもの:"); p.problems.forEach(x => console.log("  " + x)); }
  else console.log("問題なし");
}
function sizes(data) {
  const o = {};
  for (const k of Object.keys(data)) o[k] = (Buffer.byteLength(JSON.stringify(data[k])) / 1024).toFixed(1);
  return o;
}
