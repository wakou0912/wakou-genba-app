import { useState } from "react";
import { useMembers, createMemberAccount, updateMember, authErrorText, ROLES } from "./authData";
import { useWorkerList, OTHER } from "./workersData";
import { auth } from "./firebase";
import { writeGateEntry, newLoginId, isLoginId } from "./gateData";

const C = { bg: "#0d1520", line: "#1a2634", sub: "#546e7a", ink: "#cfd8dc", pri: "#4fc3f7", ok: "#66bb6a", ng: "#ef5350", warn: "#ffb74d" };
const btn = { padding: "6px 12px", borderRadius: 7, border: "none", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const card = { background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, marginBottom: 14 };
const inp = { width: "100%", background: "#0a1018", border: `1px solid ${C.line}`, borderRadius: 7, padding: "9px 10px", fontSize: 14, color: C.ink, outline: "none", fontFamily: "inherit", boxSizing: "border-box", marginBottom: 8 };

// 名前を選ぶ画面（誰でも見える）に出す内容。名前とログインIDだけ。本物のメールは出さない
const gateOf = m => ({
  name: m.workerName || "",
  loginEmail: isLoginId(m.email) ? m.email : null,
  hidden: !!m.disabled || !m.workerName,
  order: m.createdAt || "",
});

// 管理者タブ「🔑 ログイン管理」：一人ひとりのログインを作る・役割を変える・停止する
export default function MembersAdmin({ onMsg }) {
  const { loading, list, error } = useMembers();
  const workers = useWorkerList();
  const names = [...workers.list.filter(w => !w.hidden).map(w => w.name), OTHER];
  const [f, setF] = useState({ email: "", password: "", workerName: "", role: "worker" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const me = auth.currentUser?.uid;

  const add = async () => {
    setErr("");
    if (!f.email.trim() && f.role === "admin") { setErr("管理者は本人のメールアドレスで作ってね"); return; }
    if (f.password.length < 6) { setErr("最初のパスワードは6文字以上にしてね"); return; }
    if (f.role === "worker" && !f.workerName) { setErr("作業員名を選んでね"); return; }
    if (f.email.trim() && list.some(m => (m.email || "").toLowerCase() === f.email.trim().toLowerCase())) { setErr("このメールアドレスはもう登録されています"); return; }
    if (list.some(m => !m.disabled && m.workerName && m.workerName === f.workerName)) { setErr(`${f.workerName} のログインはもうあります（作り直すときは古い方を停止してから）`); return; }
    setBusy(true);
    try {
      const email = f.email.trim() || newLoginId(); // メールなし → アプリがログインIDを作る
      const now = new Date().toISOString();
      const uid = await createMemberAccount({ ...f, email });
      await writeGateEntry(uid, gateOf({ email, workerName: f.workerName, disabled: false, createdAt: now }));
      onMsg?.(`${f.workerName || email} のログインを作りました。最初のパスワードを本人に伝えてね`);
      setF({ email: "", password: "", workerName: "", role: "worker" });
    } catch (e) { setErr(authErrorText(e)); }
    setBusy(false);
  };
  const patch = async (m, p, msg) => {
    if (m.uid === me && (p.disabled || p.role === "worker")) { onMsg?.("⚠ 自分自身の管理者権限は外せません（ほかの管理者に頼んでね）"); return; }
    try { await updateMember(m.uid, p); await writeGateEntry(m.uid, gateOf({ ...m, ...p })); onMsg?.(msg); } catch (e) { onMsg?.("⚠ " + (e.message || e)); }
  };

  // 名前を選ぶ画面の一覧を、今のログイン一覧から作り直す（最初の切り替え時や、ずれたとき用）
  const syncGate = async () => {
    try { await Promise.all(list.map(m => writeGateEntry(m.uid, gateOf(m)))); onMsg?.("名前の一覧を更新しました"); }
    catch (e) { onMsg?.("⚠ " + (e.message || e)); }
  };

  const sorted = [...list].sort((a, b) => (a.disabled ? 1 : 0) - (b.disabled ? 1 : 0) || (a.role === "admin" ? -1 : 1) - (b.role === "admin" ? -1 : 1));

  return (
    <div style={{ padding: 16, maxWidth: 620, margin: "0 auto", color: C.ink }}>
      <div style={card}>
        <div style={{ fontWeight: 800, marginBottom: 8 }}>ログインを作る</div>
        <input style={inp} type="email" placeholder="メールアドレス（作業員は空でOK。管理者は本人のもの）" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />
        <input style={inp} type="text" placeholder="最初のパスワード（6文字以上）" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} />
        <div style={{ display: "flex", gap: 8 }}>
          <select style={{ ...inp, flex: 1 }} value={f.workerName} onChange={e => setF({ ...f, workerName: e.target.value })}>
            <option value="">作業員名を選ぶ</option>
            {names.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <select style={{ ...inp, width: 110 }} value={f.role} onChange={e => setF({ ...f, role: e.target.value })}>
            <option value="worker">作業員</option>
            <option value="admin">管理者</option>
          </select>
        </div>
        {err && <div style={{ color: C.ng, fontSize: 12, marginBottom: 6 }}>{err}</div>}
        <button disabled={busy} onClick={add} style={{ ...btn, background: C.pri, color: "#080e14", opacity: busy ? 0.5 : 1 }}>{busy ? "作成中…" : "作る"}</button>
        <div style={{ color: C.sub, fontSize: 11, marginTop: 8, lineHeight: 1.7 }}>
          作業員名は、出退勤・日報・経費が記録される名前。先に「👥 作業員」タブで名前を追加してから作る。<br />
          メールを空にすると、アプリがログインIDを作る（本人は名前を押してパスワードを入れるだけ）。この場合パスワードを忘れたら、古いログインを「停止」して作り直す。<br />
          本人のメールで作った人は、名前を押したあとメールも入れる。「パスワードを忘れた」から自分で再設定できる。
        </div>
      </div>

      <div style={card}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 8 }}>
          <div style={{ fontWeight: 800, flex: 1 }}>ログインの一覧（{list.filter(m => !m.disabled).length}人）</div>
          <button onClick={syncGate} style={{ ...btn, background: "transparent", color: C.sub, border: `1px solid ${C.line}` }}>名前の一覧を更新</button>
        </div>
        {loading && <div style={{ color: C.sub, fontSize: 12 }}>読み込み中…</div>}
        {error && <div style={{ color: C.ng, fontSize: 12 }}>読み込めませんでした：{error}</div>}
        {sorted.map(m => (
          <div key={m.uid} style={{ padding: "8px 0", borderBottom: `1px solid ${C.line}`, opacity: m.disabled ? 0.5 : 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{m.workerName || "（作業員名なし）"}</span>
              <span style={{ fontSize: 11, color: m.role === "admin" ? C.warn : C.sub }}>{ROLES[m.role] || m.role}{m.disabled ? "・停止中" : ""}{m.uid === me ? "・自分" : ""}</span>
              <span style={{ flex: 1 }} />
              <select value={m.workerName || ""} onChange={e => patch(m, { workerName: e.target.value }, "作業員名を変えました")}
                style={{ ...inp, width: 120, marginBottom: 0, padding: "5px 6px", fontSize: 12 }}>
                <option value="">作業員名なし</option>
                {[...new Set([...names, m.workerName].filter(Boolean))].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <button onClick={() => patch(m, { role: m.role === "admin" ? "worker" : "admin" }, "役割を変えました")}
                style={{ ...btn, background: "transparent", color: C.sub, border: `1px solid ${C.line}` }}>{m.role === "admin" ? "作業員にする" : "管理者にする"}</button>
              <button onClick={() => patch(m, { disabled: !m.disabled }, m.disabled ? "停止を解除しました" : "停止しました")}
                style={{ ...btn, background: "transparent", color: m.disabled ? C.ok : C.ng, border: `1px solid ${C.line}` }}>{m.disabled ? "戻す" : "停止"}</button>
            </div>
            <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>{isLoginId(m.email) ? "ログインID（アプリが作成）" : m.email}</div>
          </div>
        ))}
        <div style={{ color: C.sub, fontSize: 11, marginTop: 8, lineHeight: 1.7 }}>
          退職した人は「停止」にする。停止中の人はログインしてもアプリに入れない（過去のデータは残る）。<br />
          アカウント自体を消すときは Firebase コンソールの Authentication から削除する。
        </div>
      </div>
    </div>
  );
}
