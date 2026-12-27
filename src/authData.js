// 一人ひとりのログイン（Firebase Authentication）と、アプリ内の役割（管理者／作業員）
//
// ■ 保存先
//   members/{Firebase AuthのUID} … { email, workerName, role: "admin"|"worker", disabled, createdAt, updatedAt }
//     ・workerName は作業員一覧（attendance/_workers）の名前。出退勤・日報・経費はこの名前で記録される
//     ・role が "admin" の人は管理者画面に入れる（作業員としても入れる）
//     ・disabled: true にすると、ログインできてもアプリには入れない（退職時など。Firestoreルールでも弾く）
//   このドキュメントが無いアカウントは、ログインできても何も読めない（Firestoreルール側で拒否）
//
// ■ 注意
//   ・members の書き込みは管理者の「🔑 ログイン管理」タブからだけ。自動では作らない
//   ・最初の管理者（りょう）だけは、Firebaseコンソールで手で作る（docs/auth-cutover.md）
import { useEffect, useState } from "react";
import { initializeApp, deleteApp } from "firebase/app";
import {
  onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  getAuth, connectAuthEmulator, createUserWithEmailAndPassword, inMemoryPersistence, setPersistence,
} from "firebase/auth";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { auth, firestore, firebaseConfig, USE_EMULATOR } from "./firebase";

export const memberRef = uid => doc(firestore, "members", uid);
export const ROLES = { admin: "管理者", worker: "作業員" };

// ログイン状態と members の内容をまとめて見る
//   { loading, user, member, error }
//   member が null … members に登録されていない（または読めない）
//   ready … 最初の確認が終わったら true のまま（ログインし直し中に loading が true に戻っても画面を消さないため）
export function useAuthMember() {
  const [st, setSt] = useState({ loading: true, ready: false, user: null, member: null, error: null });
  useEffect(() => {
    let unsubMember = () => {};
    const unsubAuth = onAuthStateChanged(auth, user => {
      unsubMember();
      if (!user) { setSt({ loading: false, ready: true, user: null, member: null, error: null }); return; }
      setSt(s => ({ ...s, loading: true, user }));
      unsubMember = onSnapshot(memberRef(user.uid),
        snap => setSt({ loading: false, ready: true, user, member: snap.exists() ? { uid: user.uid, ...snap.data() } : null, error: null }),
        e => {
          console.warn("members/" + user.uid + " を読めませんでした", e);
          setSt({ loading: false, ready: true, user, member: null, error: e.message || String(e) });
        });
    });
    return () => { unsubMember(); unsubAuth(); };
  }, []);
  return st;
}

export const isActiveMember = m => !!m && !m.disabled && (m.role === "admin" || m.role === "worker");

export const signIn = (email, password) => signInWithEmailAndPassword(auth, email.trim(), password);
export const signOutAll = () => signOut(auth);
export const resetPassword = email => sendPasswordResetEmail(auth, email.trim());

// ログイン画面に出すエラー文
export function authErrorText(e) {
  const c = e?.code || "";
  if (c === "auth/invalid-email") return "メールアドレスの形が正しくありません";
  if (c === "auth/missing-password") return "パスワードを入れてね";
  if (c === "auth/invalid-credential" || c === "auth/wrong-password" || c === "auth/user-not-found") return "メールアドレスかパスワードが違います";
  if (c === "auth/too-many-requests") return "失敗が続いたので一時的に止まっています。少し待ってからもう一度";
  if (c === "auth/network-request-failed") return "通信できませんでした。電波のいい所でもう一度";
  if (c === "auth/user-disabled") return "このアカウントは停止されています。管理者に連絡してね";
  if (c === "auth/email-already-in-use") return "このメールアドレスはもう使われています";
  if (c === "auth/weak-password") return "パスワードは6文字以上にしてね";
  return e?.message || String(e);
}

// ─── 管理者用 ─────────────────────────────────────

export function useMembers() {
  const [st, setSt] = useState({ loading: true, list: [], error: null });
  useEffect(() => onSnapshot(collection(firestore, "members"),
    snap => setSt({ loading: false, list: snap.docs.map(d => ({ uid: d.id, ...d.data() })), error: null }),
    e => setSt({ loading: false, list: [], error: e.message || String(e) })), []);
  return st;
}

// 新しいログインを作る。
// 管理者自身のログインが切り替わらないよう、使い捨てのFirebaseアプリ（メモリ上だけ）でアカウントを作り、
// その後で管理者として members/{uid} を書く。
export async function createMemberAccount({ email, password, workerName, role }) {
  const tmp = initializeApp(firebaseConfig, "member-create-" + Date.now());
  try {
    const tmpAuth = getAuth(tmp);
    if (USE_EMULATOR) connectAuthEmulator(tmpAuth, "http://127.0.0.1:9099", { disableWarnings: true }); // 練習用データのとき
    await setPersistence(tmpAuth, inMemoryPersistence);
    const cred = await createUserWithEmailAndPassword(tmpAuth, email.trim(), password);
    const uid = cred.user.uid;
    await signOut(tmpAuth);
    const now = new Date().toISOString();
    await setDoc(memberRef(uid), { email: email.trim(), workerName, role, disabled: false, createdAt: now, updatedAt: now });
    return uid;
  } finally {
    await deleteApp(tmp).catch(() => {});
  }
}

// 既存の members を書き換える（役割・作業員名・停止）。merge なので他の項目は消さない
export const updateMember = (uid, patch) => setDoc(memberRef(uid), { ...patch, updatedAt: new Date().toISOString() }, { merge: true });
