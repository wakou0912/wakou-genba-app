import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { USE_EMULATOR } from "./firebase";

// 給与明細アプリ（wako-payroll）と同じFirebaseプロジェクト。
// 現場日報とは別プロジェクトなので、セカンダリのFirebaseアプリとして初期化する。
// 練習用データ（npm run dev:emu）のときは本番の給与プロジェクトにはつながず、エミュレーターの demo-payroll（空っぽ）につなぐ
const payrollFirebaseConfig = USE_EMULATOR ? {
  apiKey: "demo-key",
  authDomain: "demo-payroll.firebaseapp.com",
  projectId: "demo-payroll",
  storageBucket: "demo-payroll.appspot.com",
  messagingSenderId: "0",
  appId: "demo-payroll",
} : {
  apiKey: "AIzaSyDodKhfeIupTNpZOZBfnIWgwrGqMiGgPro",
  authDomain: "kabusikigaisya-wakou.firebaseapp.com",
  projectId: "kabusikigaisya-wakou",
  storageBucket: "kabusikigaisya-wakou.firebasestorage.app",
  messagingSenderId: "729487067137",
  appId: "1:729487067137:web:ab3cddf7311d4fb28a9800",
};

const payrollApp = getApps().some(a => a.name === "payroll")
  ? getApp("payroll")
  : initializeApp(payrollFirebaseConfig, "payroll");

export const payrollFirestore = getFirestore(payrollApp);
// 給与データはオーナー本人のログイン（給与アプリと同じアカウント）でだけ読み書きできる
export const payrollAuth = getAuth(payrollApp);
if (USE_EMULATOR) {
  connectFirestoreEmulator(payrollFirestore, "127.0.0.1", 8181);
  connectAuthEmulator(payrollAuth, "http://127.0.0.1:9099", { disableWarnings: true });
}

// wako-payrollのデータは users/{ownerUid}/employees, users/{ownerUid}/payrolls に
// 保存されている（wakou0912@gmail.com のFirebase Auth UID、シングルテナント運用）。
// 給与明細タブを開くときに、このUIDのアカウント（給与アプリと同じメール＋パスワード）で
// payrollAuth にログインしてもらう。Firestoreルールは「本人ログイン時だけ読み書き可」（firestore.payroll.rules）。
export const PAYROLL_OWNER_UID = "PHnAJhmqP0eyzRWmPj8FdznAc8x2";
