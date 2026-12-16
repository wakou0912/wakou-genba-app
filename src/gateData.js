// ログイン前の「名前を選ぶ画面」に出すための、誰でも読める小さなデータ
//
//   gate/{uid}         … { name, loginEmail, order, hidden }   管理者だけが書く（ログイン管理タブ）
//       ・name        … 作業員名（出退勤・日報で使う名前）
//       ・loginEmail  … アプリが作ったログイン用ID（作業員）。本物のメールで作った人（管理者など）は null
//                        → null の人は、名前を押したあとメールアドレスも入れてもらう
//   gateStatus/{name}  … { date: "YYYY-MM-DD", working: true|false, updatedAt }  打刻のたびに本人（か管理者）が書く
//
// ここには「名前」と「今日出勤中かどうか」以外は入れない（ルールで誰でも読めるため。住所・電話・給与などは絶対に入れない）
import { useEffect, useState } from "react";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { firestore } from "./firebase";

export const gateRef = uid => doc(firestore, "gate", uid);
const statusRef = name => doc(firestore, "gateStatus", name);

// 名前の一覧と、今日の出勤状況
//   list: [{ uid, name, loginEmail, working }]
export function useGate() {
  const [entries, setEntries] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [error, setError] = useState(null);
  useEffect(() => onSnapshot(collection(firestore, "gate"),
    snap => setEntries(snap.docs.map(d => ({ uid: d.id, ...d.data() }))),
    e => { setEntries([]); setError(e.message || String(e)); }), []);
  useEffect(() => onSnapshot(collection(firestore, "gateStatus"),
    snap => { const m = {}; snap.forEach(d => { m[d.id] = d.data(); }); setStatuses(m); },
    () => {}), []);
  const today = todayStr();
  const list = (entries || [])
    .filter(e => !e.hidden && e.name)
    .sort((a, b) => (a.order || "").localeCompare(b.order || ""))
    .map(e => ({ ...e, working: !!(statuses[e.name] && statuses[e.name].date === today && statuses[e.name].working) }));
  return { loading: entries === null, list, error };
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// 打刻したときに呼ぶ（失敗しても打刻そのものは止めない）
export function setGateStatus(name, working, date) {
  return setDoc(statusRef(name), { date: date || todayStr(), working: !!working, updatedAt: new Date().toISOString() })
    .catch(() => {});
}

// ログイン管理タブから呼ぶ
export const writeGateEntry = (uid, data) => setDoc(gateRef(uid), data, { merge: true });

// 作業員用のログインID（メールの形をしているが、メールは届かない。本物のメールを公開の場所に出さないため）
// 末尾 .invalid は「どこにも届かない」と決められた名前（RFC 2606）。誰かが取得してメールを受け取ることがないよう、これ以外にしない
export const LOGIN_ID_DOMAIN = "login.wakou-genba.invalid";
export function newLoginId() {
  const s = Math.random().toString(36).slice(2, 10);
  return `w-${s}@${LOGIN_ID_DOMAIN}`;
}
export const isLoginId = email => typeof email === "string" && email.endsWith("@" + LOGIN_ID_DOMAIN);
