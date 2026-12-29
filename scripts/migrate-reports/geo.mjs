// 打刻の位置（attendance/{月}/records/{id} の inGeo / outGeo）を、管理者だけが読める attendanceGeo/{id} に分けるスクリプト
//
// ※本番で動かすのは、りょうの OK をもらってから。手順と戻し方は docs/geo-split-plan.md。鍵の準備は migrate.mjs の先頭と同じ
//
//   node geo.mjs backup                        … 読むだけ。出退勤の記録と位置を全部 backups/ に保存し、保存したファイルを読み直して確かめる
//   node geo.mjs plan                          … 読むだけ。移す件数と問題を出す
//   node geo.mjs apply --backup <file> --yes   … 位置を attendanceGeo/ に書き、記録から消す（1件ずつ「書く」と「消す」を必ず同時に行う）
//                                                古いアプリが止まっていて、バックアップが今のデータと同じときだけ動く。途中で止まっても、もう一度動かせば続きから
//   node geo.mjs verify --backup <file>        … 読むだけ。バックアップの位置が全部 attendanceGeo/ にあり、記録には残っていないか
//   node geo.mjs to-records [--yes]            … 戻すとき用。今の attendanceGeo/ の位置を記録に書き戻す（新しい版で打刻した分も戻る）
//   node geo.mjs restore <file> [--yes]        … 戻すとき用（最後の手段）。バックアップの位置を記録に書き戻す。時刻などは変えない
//
// エミュレーターで試すとき: FIRESTORE_EMULATOR_HOST=127.0.0.1:8181 GCLOUD_PROJECT=demo-geo node geo.mjs ...
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { fileURLToPath } from "node:url";
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const NEW_VERSION = 3; // 位置を分けた版の APP_VERSION
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd = args[0];
const yes = args.includes("--yes");
const backupArg = (() => { const i = args.indexOf("--backup"); return i >= 0 ? args[i + 1] : null; })();
const PROJECT = process.env.GCLOUD_PROJECT || "wakou-genba";
const EMU = process.env.FIRESTORE_EMULATOR_HOST;
initializeApp(EMU ? { projectId: PROJECT } : { credential: applicationDefault(), projectId: PROJECT });
const fdb = getFirestore();
console.log(`相手: ${EMU ? `エミュレーター（${EMU} / ${PROJECT}）` : `本番 Firestore（${PROJECT}）`}`);

const stop = msg => { console.log("⚠ " + msg); process.exit(1); };
const hasOld = d => "inGeo" in d || "outGeo" in d;
const omitGeo = d => { const o = { ...d }; delete o.inGeo; delete o.outGeo; return o; };
const core = d => d && { worker: d.worker, date: d.date, ym: d.ym, in: d.in ?? null, out: d.out ?? null }; // 区・市を除いた中身
const geoRef = id => fdb.doc(`attendanceGeo/${id}`);

async function readAll() {
  const [recs, geos] = await Promise.all([fdb.collectionGroup("records").get(), fdb.collection("attendanceGeo").get()]);
  const records = recs.docs.filter(d => d.ref.parent.parent?.parent?.id === "attendance")
    .map(d => ({ id: d.id, ym: d.ref.parent.parent.id, path: d.ref.path, data: d.data(), updateTime: d.updateTime }));
  return { records, geo: new Map(geos.docs.map(d => [d.id, d.data()])) };
}
// 1件の記録から作る attendanceGeo の中身。位置が1つもなければ null（書かない）
function geoDocOf(r, cur) {
  const i = r.data.inGeo ?? cur?.in ?? null, o = r.data.outGeo ?? cur?.out ?? null;
  return i || o ? { worker: r.data.worker, date: r.data.date, ym: r.ym, in: i, out: o } : null;
}
function planOf({ records, geo }) {
  const problems = [], seen = new Map();
  for (const r of records) {
    if (seen.has(r.id)) problems.push(`同じ id の記録が2つあります: ${seen.get(r.id)} と ${r.path}`);
    seen.set(r.id, r.path);
    if (!hasOld(r.data)) continue;
    if (!r.data.worker || String(r.data.date).slice(0, 7) !== r.ym) problems.push(`名前か日付がおかしい記録: ${r.path}`);
    for (const [k, s] of [["inGeo", "in"], ["outGeo", "out"]]) {
      const g = r.data[k], c = geo.get(r.id)?.[s];
      if (g && (typeof g.lat !== "number" || typeof g.lng !== "number")) problems.push(`位置の形がおかしい記録: ${r.path} の ${k}`);
      if (g && c && !same(g, c)) problems.push(`記録と attendanceGeo で位置が違います: ${r.path} の ${k}`);
    }
  }
  const move = records.filter(r => hasOld(r.data));
  return { move, problems };
}
const count = rs => `出勤の位置 ${rs.filter(r => r.data.inGeo).length} 件・退勤の位置 ${rs.filter(r => r.data.outGeo).length} 件`;
function printPlan(all, p) {
  console.log(`出退勤の記録 ${all.records.length} 件（${new Set(all.records.map(r => r.ym)).size} か月分）/ attendanceGeo ${all.geo.size} 件`);
  console.log(`移す記録 ${p.move.length} 件（${count(p.move)}。残りは「位置なし」）`);
  p.problems.forEach(x => console.log("  NG " + x));
  console.log(p.problems.length ? `⚠ 問題が ${p.problems.length} 件あります` : "問題なし");
}
function readBackup(f) {
  if (!f) stop("--backup <バックアップファイル> を付けてね（先に node geo.mjs backup）");
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  if (j.kind !== "attendance-geo" || !Array.isArray(j.records)) stop("このファイルは geo.mjs backup で作ったものではありません");
  if (j.project !== PROJECT) stop(`このバックアップは ${j.project} のものです（今の相手は ${PROJECT}）`);
  return j;
}
function save(all, name) {
  const dir = path.join(here, "backups");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const records = all.records.map(({ id, ym, path: p, data }) => ({ id, ym, path: p, data }));
  const geo = [...all.geo].map(([id, data]) => ({ id, data }));
  fs.writeFileSync(file, JSON.stringify({ kind: "attendance-geo", project: PROJECT, savedAt: new Date().toISOString(), records, geo }));
  const back = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!same(back.records, records) || !same(back.geo, geo)) stop("保存したファイルが元のデータと違います。先に進まないでね");
  console.log(`保存しました（読み直して同じことを確認）: ${file}`);
  console.log(`  記録 ${records.length} 件（${count(all.records)}）/ attendanceGeo ${geo.length} 件`);
}
async function requireStopped() {
  const v = Number((await fdb.doc("attendance/_app").get()).data()?.requiredVersion) || 0;
  console.log(`今の requiredVersion: ${v}`);
  if (v < NEW_VERSION) stop(`先に古いアプリを止めてね: node migrate.mjs gate ${NEW_VERSION} --yes`);
}
// 1件につき2つまで書く。まとめ書き込みは全部成功か全部失敗。読んだ後に誰かが変えた記録があれば失敗する（lastUpdateTime）
async function commit(list, fn) {
  for (let i = 0; i < list.length; i += 200) {
    const b = fdb.batch();
    list.slice(i, i + 200).forEach(x => fn(b, x));
    await b.commit();
    console.log(`  ${Math.min(i + 200, list.length)} / ${list.length}`);
  }
}

if (cmd === "backup") {
  save(await readAll(), "attendance-geo");
} else if (cmd === "plan") {
  const all = await readAll(), p = planOf(all);
  printPlan(all, p);
  process.exit(p.problems.length ? 1 : 0);
} else if (cmd === "apply") {
  const bk = readBackup(backupArg);
  await requireStopped();
  const all = await readAll(), p = planOf(all);
  printPlan(all, p);
  if (p.problems.length) stop("問題があるので書き込みません");
  const saved = new Map(bk.records.map(r => [r.path, r.data]));
  const notSaved = p.move.filter(r => !same(saved.get(r.path), r.data));
  if (notSaved.length) stop(`バックアップの後に変わった記録が ${notSaved.length} 件あります。もう一度 backup からやってね`);
  if (!p.move.length) { console.log("移すものはありません（もう移しかえ済み）"); process.exit(0); }
  if (!yes) stop("書き込むときは --yes を付けてね");
  await commit(p.move, (b, r) => {
    const g = geoDocOf(r, all.geo.get(r.id));
    if (g) b.set(geoRef(r.id), g, { merge: true }); // 保存済みの区・市（inPlace / outPlace）は残す
    b.update(fdb.doc(r.path), { inGeo: FieldValue.delete(), outGeo: FieldValue.delete() }, { lastUpdateTime: r.updateTime });
  });
  console.log("完了。次は node geo.mjs verify --backup <同じファイル>");
} else if (cmd === "verify") {
  const bk = readBackup(backupArg), all = await readAll();
  const now = new Map(all.records.map(r => [r.path, r.data])), oldGeo = new Map(bk.geo.map(g => [g.id, g.data]));
  const left = all.records.filter(r => hasOld(r.data)).length;
  let missing = 0, wrong = 0, changed = 0, extra = 0;
  const want = new Set();
  for (const r of bk.records) {
    const d = now.get(r.path);
    if (!d) { missing++; continue; }
    if (!same(omitGeo(d), omitGeo(r.data))) changed++;
    const g = geoDocOf(r, oldGeo.get(r.id));
    if (g) { want.add(r.id); if (!same(core(all.geo.get(r.id)), g)) wrong++; }
  }
  for (const id of all.geo.keys()) if (!want.has(id)) extra++;
  const line = (ok, t) => console.log(`${ok ? "OK" : "NG"} ${t}`);
  line(!missing, `バックアップの記録 ${bk.records.length} 件が全部ある（ない ${missing} 件）`);
  line(!changed, `位置のほかは変わっていない（違う ${changed} 件）`);
  line(!wrong, `位置 ${want.size} 件が attendanceGeo に同じ中身である（違う ${wrong} 件）`);
  line(!left, `記録の中に位置が残っていない（残り ${left} 件）`);
  line(!extra, `いらない位置がない（${extra} 件）`);
  const ng = missing + changed + wrong + left + extra;
  console.log(ng ? "⚠ 一致していません。先に進まないでね" : "全部一致しました");
  process.exit(ng ? 1 : 0);
} else if (cmd === "to-records" || cmd === "restore") {
  const bk = cmd === "restore" ? readBackup(args[1]) : null;
  const all = await readAll();
  const byPath = new Map(all.records.map(r => [r.path, r]));
  const jobs = [], lost = [];
  if (bk) {
    const oldGeo = new Map(bk.geo.map(g => [g.id, g.data]));
    for (const r of bk.records) { const g = geoDocOf(r, oldGeo.get(r.id)), cur = byPath.get(r.path); if (!g) continue; if (cur) jobs.push({ cur, g }); else lost.push(r.path); }
  } else {
    const byId = new Map(all.records.map(r => [r.id, r]));
    for (const [id, g] of all.geo) { const cur = byId.get(id); if (cur) jobs.push({ cur, g }); else lost.push("attendanceGeo/" + id); }
  }
  // 記録にもう位置が入っていれば、それを優先して空いている側だけ埋める
  const todo = jobs.map(({ cur, g }) => ({ cur, inGeo: cur.data.inGeo ?? g.in ?? null, outGeo: cur.data.outGeo ?? g.out ?? null }))
    .filter(x => !same(x.cur.data.inGeo, x.inGeo) || !same(x.cur.data.outGeo, x.outGeo));
  console.log(`位置を記録に書き戻す: ${todo.length} 件（もう入っている ${jobs.length - todo.length} 件）`);
  if (lost.length) console.log(`⚠ 相手の記録がない位置 ${lost.length} 件（書き戻しません）: ${lost.slice(0, 5).join(", ")}`);
  if (!todo.length) process.exit(0);
  await requireStopped();
  if (!yes) stop("書き戻すときは --yes を付けてね");
  save(all, "attendance-geo_before-" + cmd);
  await commit(todo, (b, x) => b.update(fdb.doc(x.cur.path), { inGeo: x.inGeo, outGeo: x.outGeo }, { lastUpdateTime: x.cur.updateTime }));
  console.log("書き戻しました。attendanceGeo/ は消していません（管理者しか読めない）");
} else {
  console.log("node geo.mjs backup | plan | apply --backup <file> --yes | verify --backup <file> | to-records [--yes] | restore <file> [--yes]");
}
