// 打刻の位置を出す小さい地図（国土地理院の地図。APIキーなし）。管理者の出退勤タブだけで使う
// 地図の画像（256pxの正方形）を並べて、真ん中に印を置くだけ。出典の表示とリンクは利用条件なので消さない
import { useEffect, useRef, useState } from "react";

const T = 256, MIN_Z = 10, MAX_Z = 18, H = 200;
const btn = { width: 40, height: 40, borderRadius: 8, border: "1px solid #90a4ae", background: "#fff", color: "#263238", fontSize: 20, fontWeight: 700, lineHeight: 1, cursor: "pointer", fontFamily: "inherit" };

export default function GeoMap({ geo, color, label }) {
  const [z, setZ] = useState(16);
  const [w, setW] = useState(0);
  const box = useRef(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  // 緯度・経度 → 地図全体の中での位置（px）
  const n = 2 ** z, rad = geo.lat * Math.PI / 180;
  const cx = (geo.lng + 180) / 360 * n * T;
  const cy = (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2 * n * T;
  const left = Math.round(cx - w / 2), top = Math.round(cy - H / 2);
  const tiles = [];
  if (w) for (let x = Math.floor(left / T); x * T < left + w; x++) for (let y = Math.floor(top / T); y * T < top + H; y++) tiles.push([x, y]);
  // GPSの誤差の範囲（半径 acc m）
  const r = (geo.acc || 0) / (156543.034 * Math.cos(rad) / n);

  return (
    <div>
      <div ref={box} role="img" aria-label={label} style={{ position: "relative", height: H, overflow: "hidden", borderRadius: 8, background: "#e0e0e0" }}>
        {tiles.map(([x, y]) => (
          <img key={`${z}/${x}/${y}`} src={`https://cyberjapandata.gsi.go.jp/xyz/std/${z}/${x}/${y}.png`} alt="" draggable={false} referrerPolicy="no-referrer"
            style={{ position: "absolute", left: x * T - left, top: y * T - top, width: T, height: T, maxWidth: "none" }} />
        ))}
        {r > 8 && <div style={{ position: "absolute", left: w / 2 - r, top: H / 2 - r, width: r * 2, height: r * 2, boxSizing: "border-box", borderRadius: "50%", background: color + "30", border: `1px solid ${color}` }} />}
        <div style={{ position: "absolute", left: w / 2 - 8, top: H / 2 - 8, width: 16, height: 16, boxSizing: "border-box", borderRadius: "50%", background: color, border: "3px solid #fff", boxShadow: "0 0 4px rgba(0,0,0,.7)" }} />
        <div style={{ position: "absolute", right: 6, top: 6, display: "flex", flexDirection: "column", gap: 4 }}>
          <button type="button" aria-label="地図を拡大" disabled={z >= MAX_Z} onClick={() => setZ(v => v + 1)} style={btn}>＋</button>
          <button type="button" aria-label="地図を縮小" disabled={z <= MIN_Z} onClick={() => setZ(v => v - 1)} style={btn}>−</button>
        </div>
      </div>
      <div style={{ fontSize: 10, color: "#78909c", textAlign: "right", marginTop: 2 }}>
        出典：<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer" style={{ color: "#78909c" }}>国土地理院（地理院タイル）</a>
      </div>
    </div>
  );
}
