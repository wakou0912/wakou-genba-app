// ルールの控えを比べる（読むだけ。どこにも書かない・ネットにもつながない）
//   node scripts/compare-rules.mjs <控えのファイル> [比べる相手のファイル ...]
//   相手を書かなければ docs/rules-backup-20261217.rules・docs/rules-step1.rules・firestore.rules と比べる
//   コメント（// の行末まで）と空白・改行の違いは無視して、中身が同じかを見る
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [mine, ...others] = process.argv.slice(2);
if (!mine) { console.log("node scripts/compare-rules.mjs <控えのファイル> [比べる相手 ...]"); process.exit(1); }
const targets = others.length ? others : ["docs/rules-backup-20261217.rules", "docs/rules-step1.rules", "firestore.rules"].map(f => path.join(root, f));

const strip = s => s.replace(/\r/g, "").replace(/\/\/[^\n]*/g, "");
const norm = s => strip(s).replace(/\s+/g, "");
const lines = s => strip(s).split("\n").map(l => l.trim()).filter(Boolean);

const a = fs.readFileSync(mine, "utf8");
console.log(`控え: ${mine}`);
for (const t of targets) {
  const b = fs.readFileSync(t, "utf8");
  if (norm(a) === norm(b)) { console.log(`  同じ  ${path.relative(root, t)}`); continue; }
  const la = lines(a), lb = lines(b);
  const onlyA = la.filter(l => !lb.includes(l)), onlyB = lb.filter(l => !la.includes(l));
  console.log(`  違う  ${path.relative(root, t)}（控えにだけある行 ${onlyA.length}・相手にだけある行 ${onlyB.length}）`);
  onlyA.slice(0, 8).forEach(l => console.log(`      控え: ${l}`));
  onlyB.slice(0, 8).forEach(l => console.log(`      相手: ${l}`));
}
