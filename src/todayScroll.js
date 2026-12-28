// 「今日」ボタンの動き：今月に切り替えてから、今日（なければいちばん近い日）の日報までスクロール
import { useCallback, useEffect, useRef, useState } from "react";
import { isoDate, normDate } from "./attendanceData";

// 日報の日付の中から、今日にいちばん近い日を選ぶ（前と後ろが同じ近さなら前の日）。日付のある日報がなければ ""
export function nearestDate(dates, today) {
  const t = Date.parse(today);
  let best = "", bestGap = Infinity;
  for (const raw of dates) {
    const d = normDate(raw);
    if (!d) continue;
    const gap = Math.abs(Date.parse(d) - t);
    if (gap < bestGap || (gap === bestGap && d < best)) { best = d; bestGap = gap; }
  }
  return best;
}

// rows: 今一覧に出ている日報 / month: 選んでいる月（"2026/12"）
// 一覧の中の、日付ごとの目印（data-day="2026-12-28"）の所までスクロールする
export function useTodayScroll({ rows, month, setMonth, onEmpty }) {
  const [req, setReq] = useState(null); // 押したときの今日の日付（押すたびに新しくなる）
  const goToday = useCallback(() => {
    const today = isoDate();
    setMonth(today.slice(0, 7).replace("-", "/"));
    setReq({ today });
  }, [setMonth]);
  const done = useRef(null);
  // 月を切り替えた後の一覧が画面に出てからスクロールする
  useEffect(() => {
    if (!req || done.current === req || month !== req.today.slice(0, 7).replace("-", "/")) return;
    done.current = req;
    const day = nearestDate(rows.map(r => r.date), req.today);
    const el = day && document.querySelector(`[data-day="${day}"], [data-row-day="${day}"]`); // フィルターは日付の見出しが無いのでカードを見る
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    else onEmpty?.();
  }, [req, month, rows, onEmpty]);
  return goToday;
}
