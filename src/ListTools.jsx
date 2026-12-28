// 日報の一覧で使うボタン（作業員・管理者で共通）
//   ListMenu       … 画面の右下に固定した丸いメニューボタン。押すと上に項目が開く
//   TodayButton    … 「今日」ボタン（動きは todayScroll.js）
import { useEffect, useState } from "react";

export function TodayButton({ onClick }) {
  return (
    <button type="button" onClick={onClick} title="今月の、今日の日報へ移動"
      style={{ padding: "8px 14px", borderRadius: 7, border: "1px solid #1e4a5a", background: "#0d2030", color: "#4fc3f7", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>
      今日
    </button>
  );
}

const SIZE = 56;   // 丸いボタンの大きさ（スマホで押しやすい大きさ）
const EDGE = 16;   // 画面の端からのすき間
// メニューを置いた所（一覧の最後）に空けておく高さ。いちばん下まで動かしたとき、最後の日報のボタンが丸いボタンの下に隠れないようにする
const LIST_MENU_SPACE = SIZE + EDGE * 2;

// items: [{ key, label, color, onClick }]（使えない項目は渡さない＝出さない）。「一番上へ」はいつも出す
// count: 選んでいる件数。1件以上なら丸いボタンに出す
// 重なりの順（zIndex）は、編集などの画面（1000〜）より下にする
export function ListMenu({ items = [], count = 0 }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = e => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const all = [{ key: "top", label: "⬆ 一番上へ", color: "#4fc3f7", onClick: () => window.scrollTo({ top: 0, behavior: "smooth" }) }, ...items];
  return (<>
    <div style={{ height: LIST_MENU_SPACE }} />
    {/* メニューの外を押したら閉じるだけ（下にある編集ボタンなどを間違って押さないように、透明の板で受ける） */}
    {open && <div data-testid="list-menu-outside" onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 90 }} />}
    <div style={{ position: "fixed", right: EDGE, bottom: EDGE, zIndex: 91, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 10, pointerEvents: "none", fontFamily: "'Noto Sans JP',sans-serif" }}>
      {open && (
        <div id="list-menu" style={{ pointerEvents: "auto", background: "#0d1520", border: "1px solid #1e4a5a", borderRadius: 12, padding: 6, minWidth: 210, boxShadow: "0 8px 28px rgba(0,0,0,.6)" }}>
          {all.map((it, i) => (
            <button key={it.key} type="button" onClick={() => { setOpen(false); it.onClick(); }}
              style={{ display: "block", width: "100%", minHeight: 48, padding: "0 14px", border: "none", borderTop: i ? "1px solid #1a2634" : "none", background: "transparent", color: it.color, fontSize: 14, fontWeight: 700, textAlign: "left", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>
              {it.label}
            </button>
          ))}
        </div>
      )}
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-controls="list-menu"
        aria-label={(open ? "メニューを閉じる" : "メニューを開く") + (count > 0 ? `（${count}件選択中）` : "")}
        style={{ pointerEvents: "auto", position: "relative", width: SIZE, height: SIZE, padding: 0, borderRadius: "50%", border: "none", background: "#4fc3f7", color: "#080e14", fontSize: 24, fontWeight: 900, lineHeight: 1, cursor: "pointer", boxShadow: "0 4px 16px rgba(0,0,0,.55)", fontFamily: "inherit" }}>
        {open ? "✕" : "☰"}
        {count > 0 && (
          <span style={{ position: "absolute", top: -4, right: -4, minWidth: 22, height: 22, padding: "0 6px", boxSizing: "border-box", borderRadius: 11, background: "#ef5350", color: "#fff", border: "2px solid #080e14", fontSize: 11, fontWeight: 800, lineHeight: "18px", textAlign: "center" }}>{count}</span>
        )}
      </button>
    </div>
  </>);
}
