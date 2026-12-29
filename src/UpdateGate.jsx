// アプリが古いままの画面を止めて「更新してください」を出す。
// Firestore の attendance/_app の requiredVersion が APP_VERSION より大きいときだけ表示する（読むだけ）。
// データの保存場所を変えるときは、このAPP_VERSIONを上げた版を公開してから requiredVersion を同じ数にする。
import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { firestore } from "./firebase";

// 2 … 日報を月ごと（reports/）に移した版（2026-12）。1 の版は db/main の rows を読むので、移しかえの後は requiredVersion=2 で止める
// 3 … 打刻の位置を記録から attendanceGeo/ に分けた版。2 の版は位置を記録の中に書くので、移しかえのときに requiredVersion=3 で止める
export const APP_VERSION = 3;

export function UpdateScreen() {
  // GitHub Pages はページを最大10分キャッシュするので、URLを変えて読み直す
  const reload = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("v", Date.now());
    window.location.replace(url);
  };
  return (
    <div style={{ minHeight: "100vh", background: "#080e14", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: 24, textAlign: "center", color: "#cfd8dc", fontFamily: "'Noto Sans JP',sans-serif" }}>
      <div style={{ fontSize: 40 }}>🔄</div>
      <div style={{ fontSize: 18, fontWeight: 900, color: "#4fc3f7" }}>アプリが古くなっています</div>
      <div style={{ fontSize: 14, lineHeight: 1.8 }}>下のボタンを押して更新してください。<br />更新するまで入力はできません。</div>
      <button onClick={reload} style={{ marginTop: 8, width: "100%", maxWidth: 280, padding: 14, borderRadius: 8, border: "none", background: "#4fc3f7", color: "#080e14", fontSize: 16, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>更新する</button>
    </div>
  );
}

export default function UpdateGate({ children }) {
  const [outdated, setOutdated] = useState(false);
  useEffect(() => onSnapshot(
    doc(firestore, "attendance", "_app"),
    snap => setOutdated(Number(snap.data()?.requiredVersion) > APP_VERSION),
    () => {} // 読めないときは止めない
  ), []);
  return outdated ? <UpdateScreen /> : children;
}
