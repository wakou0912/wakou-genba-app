// 作業員の一覧（ログイン画面・日報・集計などで共通に使う）
//
// 保存先: Firestore の attendance/_workers（出退勤と同じ権限で読み書きできる場所。db/main は触らない）
//   { list: [{ name, hidden, addedAt }], updatedAt }
// ・ドキュメントが無いときは、下の DEFAULT_LIST を使うだけ（自動では書き込まない）
// ・読めないとき／中身の形がおかしいときは、エラーを出す。その状態では変更（保存）させない
// ・書き込むのは、管理者が「作業員」タブで追加・非表示・並び替えを押したときだけ
// ・書き込みはトランザクションで、Firestore にある最新の一覧を読み直し、その1人分だけを変えて戻す。
//   画面が持っている一覧（古いかもしれない）で丸ごと上書きはしない
//   （2台で同時に触っても、片方の追加がもう片方の保存で消えない）
// ・非表示（退職など）にしても、過去の日報や出退勤のデータは消さない
import { useEffect, useState } from "react";
import { doc, onSnapshot, runTransaction } from "firebase/firestore";
import { firestore } from "./firebase";

export const OTHER = "その他";
export const DEFAULT_LIST = ["高橋凌", "羽田野了", "安藤薫", "落合和磨"].map(name => ({ name, hidden: false, addedAt: null }));

// 画面で使う配列（中身を入れ替えて使う。末尾は必ず「その他」）
export const WORKERS = [...DEFAULT_LIST.map(w => w.name), OTHER];

const workersRef = () => doc(firestore, "attendance", "_workers");
const validList = l => Array.isArray(l) && l.length > 0 && l.every(w => w && typeof w.name === "string" && w.name);
const BAD_SHAPE = "保存されている作業員の一覧の形が正しくありません";
const applyWorkers = list => {
  const names = list.filter(w => !w.hidden).map(w => w.name).filter(n => n !== OTHER);
  WORKERS.splice(0, WORKERS.length, ...names, OTHER);
};

// 変更を拾って WORKERS を更新する。App の一番上で1回だけ呼ぶ（読むだけ。書き込みはしない）
//   戻り値: 読めなかったときのエラー文（読めていれば null）
//   読み込みエラーで見張りが止まったら、30秒ごとに張り直す
export function useWorkersSync() {
  const [st, setSt] = useState({ tick: 0, error: null });
  useEffect(() => {
    let unsub = () => {}, timer = null, stopped = false;
    const start = () => {
      unsub = onSnapshot(workersRef(), snap => {
        if (!snap.exists()) { setSt(s => ({ ...s, error: null })); return; } // まだ保存されていない → 初期の4人のまま
        const l = snap.data().list;
        if (validList(l)) { applyWorkers(l); setSt(s => ({ tick: s.tick + 1, error: null })); }
        else { console.error(BAD_SHAPE, l); setSt(s => ({ ...s, error: BAD_SHAPE })); }
      }, e => {
        console.error("作業員の一覧（attendance/_workers）を読めませんでした", e);
        setSt(s => ({ ...s, error: e.message || String(e) }));
        if (!stopped) timer = setTimeout(start, 30000);
      });
    };
    start();
    return () => { stopped = true; clearTimeout(timer); unsub(); };
  }, []);
  return st.error;
}

// 管理画面用：非表示の人も含めた全員の一覧
//   saved … Firestore に一覧が保存されているか（false のときは初期の4人を表示している）
//   error … 読めない／形がおかしい。このときは変更させない（初期の4人などで上書きしないため）
export function useWorkerList() {
  const [state, setState] = useState({ loading: true, list: DEFAULT_LIST, saved: false, error: null });
  useEffect(() => onSnapshot(workersRef(), snap => {
    if (!snap.exists()) {
      // 端末の中の情報だけで「無い」と言っているときは信用しない（サーバーの答えを待つ）
      if (snap.metadata.fromCache) return;
      setState({ loading: false, list: DEFAULT_LIST, saved: false, error: null });
      return;
    }
    const l = snap.data().list;
    if (validList(l)) setState({ loading: false, list: l, saved: true, error: null });
    else {
      console.error(BAD_SHAPE, l);
      setState({ loading: false, list: Array.isArray(l) ? l.filter(w => w && typeof w.name === "string" && w.name) : [], saved: true, error: BAD_SHAPE });
    }
  }, e => {
    console.error("作業員の一覧（attendance/_workers）を読めませんでした", e);
    setState(s => ({ ...s, loading: false, error: e.message || String(e) }));
  }), []);
  return state;
}

// Firestore にある最新の一覧を読み、change で1人分だけ変えて書き戻す（トランザクション）
//   allowCreate … 画面で「まだ保存されていない」と確認できているときだけ true。
//                 そのときに限り、サーバーにも一覧が無ければ初期の4人を元に作る
async function updateList(change, { allowCreate = false } = {}) {
  await runTransaction(firestore, async tx => {
    const snap = await tx.get(workersRef());
    let list;
    if (snap.exists()) {
      list = snap.data().list;
      if (!validList(list)) throw new Error(BAD_SHAPE + "。変更しませんでした");
    } else {
      if (!allowCreate) throw new Error("作業員の一覧を確認できませんでした。ページを読み込み直してね");
      list = DEFAULT_LIST;
    }
    const next = change(list.map(w => ({ ...w })));
    if (!validList(next)) throw new Error("作業員が0人になるので変更できません");
    if (!next.some(w => !w.hidden)) throw new Error("表示する作業員が0人になるので変更できません");
    tx.set(workersRef(), { list: next, updatedAt: new Date().toISOString() });
  });
}

const indexOf = (list, name) => {
  const i = list.findIndex(w => w.name === name);
  if (i < 0) throw new Error(`${name} は一覧にいません（ほかの端末で変更された可能性があります）`);
  return i;
};

// 1人追加（同じ名前が最新の一覧にあれば追加しない）
export const addWorker = (name, opts) => updateList(list => {
  const n = (name || "").trim();
  const e = checkName(n, list);
  if (e) throw new Error(e);
  return [...list, { name: n, hidden: false, addedAt: new Date().toISOString() }];
}, opts);

// 1人の表示／非表示を切り替える（hidden に指定した値にする）
export const setWorkerHidden = (name, hidden, opts) => updateList(list => {
  const i = indexOf(list, name);
  list[i] = { ...list[i], hidden: !!hidden };
  return list;
}, opts);

// 1人の並び順を上下に1つ動かす（d = -1 で上、1 で下）
export const moveWorker = (name, d, opts) => updateList(list => {
  const i = indexOf(list, name), j = i + d;
  if (j < 0 || j >= list.length) return list;
  [list[i], list[j]] = [list[j], list[i]];
  return list;
}, opts);

// 名前のチェック（Firestoreのドキュメント名にも使うので / は禁止）
export const checkName = (name, list) => {
  const n = (name || "").trim();
  if (!n) return "名前を入れてね";
  if (n.length > 20) return "名前が長すぎます（20文字まで）";
  if (/[/\\]/.test(n) || n.startsWith("_")) return "使えない文字が入っています";
  if (n === OTHER) return "「その他」は最初からあります";
  if (list.some(w => w.name.replace(/\s/g, "") === n.replace(/\s/g, ""))) return "同じ名前がすでにあります";
  return null;
};
