// ログイン画面まわり（名前を選ぶ → その人のパスワード）
//   GateScreen     … 最初の画面。名前の一覧と今日の出勤状況、管理者ボタン
//   NoMemberScreen … ログインはできたが、members に登録されていない／停止中のとき
import { useEffect, useState } from "react";
import { signIn, signOutAll, resetPassword, authErrorText, isActiveMember } from "./authData";
import { useGate } from "./gateData";
import { checkLoginDevice, requestLoginDevice, claimAdminDeviceIfAllowed } from "./attendanceData";

const C = { ok: "#66bb6a", bg: "#080e14", card: "#0d1520", line: "#1a2634", sub: "#546e7a", ink: "#cfd8dc", pri: "#4fc3f7", ng: "#ef5350", warn: "#ffb74d" };
const page = { minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Noto Sans JP',sans-serif", padding: 16, boxSizing: "border-box" };
const box = { width: 360, maxWidth: "100%" };
const input = { width: "100%", padding: "14px", borderRadius: 8, border: `1px solid ${C.line}`, background: C.card, color: C.ink, fontSize: 14, fontFamily: "inherit", outline: "none", marginBottom: 8, boxSizing: "border-box" };
const priBtn = { width: "100%", padding: "14px", borderRadius: 8, border: "none", background: C.pri, color: "#080e14", fontSize: 14, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" };
const subBtn = { width: "100%", marginTop: 10, padding: "10px", borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.sub, fontSize: 12, cursor: "pointer", fontFamily: "inherit" };

function Title() {
  return (
    <div style={{ textAlign: "center", marginBottom: 36 }}>
      <div style={{ color: C.pri, fontSize: 10, letterSpacing: 5, fontWeight: 700, marginBottom: 10 }}>WORK MANAGEMENT SYSTEM</div>
      <div style={{ color: "#fff", fontSize: 36, fontWeight: 900, letterSpacing: -2 }}>現場日報</div>
      <div style={{ color: "#263238", fontSize: 12, marginTop: 6 }}>株式会社ワコウ</div>
    </div>
  );
}

// 最初の画面：名前の一覧（名前の横に今日の出勤状況）。ログインしていなくても出る
//   ・名前を押す → この端末でその人としてログイン済みならそのまま入る。違えばその人のパスワードを聞く
//   ・管理者としてログイン中なら、どの名前でもパスワードなしで作業員として入れる（管理者端末の代わり）
//   ・「管理者」ボタン → 管理者画面へ（未ログインならメール＋パスワード）
// ここで見えるのは gate / gateStatus（名前と出勤中かどうか）だけ。日報などはログインして名前を選ぶまで読まない
export function GateScreen({ a, onEnter }) {
  const { list, loading, error } = useGate();
  const member = isActiveMember(a.member) ? a.member : null;
  const isAdmin = member?.role === "admin";
  const [ask, setAsk] = useState(null);      // { kind:"worker", entry } | { kind:"admin" }
  const [pending, setPending] = useState(null); // ログイン後に入る先 { kind, name }
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [dg, setDg] = useState(null); // 端末チェック {status, msg, name}
  // 開発サーバーでは本番の端末データを勝手に書かないよう、?devcheck=1 を付けたときだけ端末チェック
  const devCheckOn = !import.meta.env.DEV || /[?&]devcheck=1/.test(window.location.search);

  const workerEnter = async name => {
    if (!devCheckOn) { onEnter({ role: "worker", name }); return; }
    setDg({ status: "checking", name });
    try {
      const r = await checkLoginDevice(name);
      if (r === "ok") { setDg(null); onEnter({ role: "worker", name }); }
      else setDg({ status: r, name });
    } catch (e) { setDg({ status: "error", msg: e.message || String(e), name }); }
  };
  const askAdd = async () => {
    try { await requestLoginDevice(dg.name); setDg({ ...dg, status: "requested" }); }
    catch (e) { setDg({ ...dg, status: "error", msg: e.message || String(e) }); }
  };
  const adminEnter = () => { claimAdminDeviceIfAllowed().catch(() => {}); onEnter({ role: "admin", name: "管理者" }); };

  // ログインが済んで members が読めたら、押した先へ進む
  useEffect(() => {
    if (!pending || a.loading || !a.user) return;
    if (!member) {
      // ログインはできたが members を使えない（未登録・停止中・ルールで読めない）。黙って止まらず理由を出す
      // pending は残す（あとで members が読めるようになれば、そのまま先へ進む）
      setErr(notMemberText(a)); // eslint-disable-line react-hooks/set-state-in-effect
      return;
    }
    // ログイン完了（外の状態の変化）を受けて次の画面へ進めるための処理なので、ここで state を変える
    const p = pending; setPending(null); setAsk(null); setPw("");
    if (p.kind === "admin") { if (isAdmin) adminEnter(); else setErr("このアカウントは管理者ではありません"); return; }
    if (member.workerName === p.name) { if (isAdmin) onEnter({ role: "worker", name: p.name }); else workerEnter(p.name); }
    else if (isAdmin) onEnter({ role: "worker", name: p.name });
    else setErr(`このアカウントは ${member.workerName} さんのものです`);
  }, [pending, a.loading, a.user, member, a.member, a.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const tapName = entry => {
    setErr(""); setNote(""); setDg(null);
    if (member && (member.workerName === entry.name || isAdmin)) {
      if (!isAdmin && member.workerName === entry.name) workerEnter(entry.name);
      else onEnter({ role: "worker", name: entry.name });
      return;
    }
    setAsk({ kind: "worker", entry }); setEmail(""); setPw("");
  };
  const tapAdmin = () => {
    setErr(""); setNote(""); setDg(null);
    if (isAdmin) { adminEnter(); return; }
    setAsk({ kind: "admin" }); setEmail(""); setPw("");
  };

  const submit = async () => {
    if (busy || !ask) return;
    const loginEmail = ask.kind === "worker" && ask.entry.loginEmail ? ask.entry.loginEmail : email;
    if (!loginEmail.trim()) { setErr("メールアドレスを入れてね"); return; }
    setBusy(true); setErr("");
    try {
      if (a.user) await signOutAll(); // 別の人としてログインし直す
      setPending(ask.kind === "admin" ? { kind: "admin" } : { kind: "worker", name: ask.entry.name });
      await signIn(loginEmail, pw);
    } catch (e) { setPending(null); setErr(ask.kind === "worker" && ask.entry.loginEmail ? "パスワードが違います" : authErrorText(e)); }
    setBusy(false);
  };
  const forgot = async () => {
    setErr(""); setNote("");
    if (ask?.kind === "worker" && ask.entry.loginEmail) { setNote("パスワードを忘れたときは管理者に作り直してもらってね"); return; }
    if (!email.trim()) { setErr("先にメールアドレスを入れてね"); return; }
    try { await resetPassword(email); setNote("パスワード再設定のメールを送りました"); }
    catch (e) { setErr(authErrorText(e)); }
  };

  const needEmail = ask && !(ask.kind === "worker" && ask.entry.loginEmail);
  const signedInButNotMember = a.user && !a.loading && !member;

  return (
    <div style={page}>
      <div style={box}>
        <Title />

        {!ask && !dg && (<>
          <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
            <div style={{ color: "#37474f", fontSize: 10, fontWeight: 700, letterSpacing: 2, flex: 1 }}>名前を選んでね</div>
            <span style={{ fontSize: 10, color: C.sub }}><Dot on /> 出勤中 <span style={{ marginLeft: 8 }} /><Dot /> 出勤外</span>
          </div>
          {loading && <div style={{ color: C.sub, fontSize: 12 }}>読み込み中…</div>}
          {error && <div style={{ color: C.ng, fontSize: 12, marginBottom: 8 }}>名前の一覧を読めませんでした：{error}</div>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {list.map(e => (
              <button key={e.uid} onClick={() => tapName(e)}
                style={{ padding: "14px 8px", borderRadius: 10, border: `1px solid ${member?.workerName === e.name ? C.pri : C.line}`, background: C.card, color: "#b0bec5", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                <span>{e.name}</span>
                <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 9, background: e.working ? "rgba(102,187,106,.18)" : "rgba(84,110,122,.18)", color: e.working ? C.ok : C.sub }}>{e.working ? "出勤中" : "出勤外"}</span>
              </button>
            ))}
          </div>
          <button onClick={tapAdmin} style={{ ...subBtn, marginTop: 14 }}>管理者</button>
          {signedInButNotMember && !err && <div style={{ color: C.warn, fontSize: 12, marginTop: 10 }}>{notMemberText(a)}</div>}
          {err && <div style={{ color: C.ng, fontSize: 12, marginTop: 10 }}>{err}</div>}
          {a.user && (
            <button onClick={() => signOutAll()} style={{ ...subBtn, border: "none", fontSize: 11 }}>
              この端末のログインを解除{member?.workerName ? `（${member.workerName}）` : ""}
            </button>
          )}
        </>)}

        {ask && (<>
          <div style={{ color: C.ink, fontSize: 15, fontWeight: 800, marginBottom: 12, textAlign: "center" }}>
            {ask.kind === "admin" ? "管理者ログイン" : `${ask.entry.name} さん`}
          </div>
          {needEmail && <input type="email" autoComplete="username" value={email} onChange={e => { setEmail(e.target.value); setErr(""); }} placeholder="メールアドレス" style={input} />}
          <input type="password" autoComplete="current-password" autoFocus value={pw} onChange={e => { setPw(e.target.value); setErr(""); }}
            onKeyDown={e => e.key === "Enter" && submit()} placeholder="パスワード" style={{ ...input, borderColor: err ? C.ng : C.line }} />
          {err && <div style={{ color: C.ng, fontSize: 12, marginBottom: 8 }}>{err}</div>}
          {note && <div style={{ color: C.pri, fontSize: 12, marginBottom: 8 }}>{note}</div>}
          <button onClick={submit} disabled={busy} style={{ ...priBtn, opacity: busy ? 0.6 : 1 }}>{busy ? "確認中…" : "ログイン"}</button>
          <button onClick={forgot} style={subBtn}>パスワードを忘れた</button>
          <button onClick={() => { setAsk(null); setErr(""); setNote(""); }} style={{ ...subBtn, border: "none" }}>← 名前の一覧に戻る</button>
        </>)}

        {dg && (
          <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, padding: "12px 14px", fontSize: 12, color: "#90a4ae", lineHeight: 1.7 }}>
            {dg.status === "checking" && <div>{dg.name} の端末を確認中…</div>}
            {dg.status === "blocked" && (<>
              <div style={{ color: C.ng, fontWeight: 700, marginBottom: 6 }}>この端末は {dg.name} として登録されていません</div>
              <div style={{ marginBottom: 8 }}>{dg.name} には別の端末が登録されています。管理者に追加を依頼してね。</div>
              <button onClick={askAdd} style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: C.pri, color: "#080e14", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>管理者にこの端末の追加を依頼</button>
            </>)}
            {dg.status === "requested" && (<>
              <div style={{ color: C.warn, fontWeight: 700, marginBottom: 6 }}>⏳ 追加依頼中（管理者の承認待ち）</div>
              <button onClick={() => workerEnter(dg.name)} style={{ padding: "8px 14px", borderRadius: 8, border: `1px solid ${C.line}`, background: "transparent", color: C.pri, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>承認されたか確認</button>
            </>)}
            {dg.status === "error" && <div style={{ color: C.ng }}>端末を確認できませんでした：{dg.msg}</div>}
            {dg.status !== "checking" && <button onClick={() => setDg(null)} style={{ ...subBtn, border: "none" }}>← 名前の一覧に戻る</button>}
          </div>
        )}
      </div>
    </div>
  );
}

// ログインはできたのに members を使えないときの説明
function notMemberText(a) {
  if (a.error) return `ログインはできましたが、登録情報（members）を読めませんでした：${a.error}`;
  if (a.member?.disabled) return "このアカウントは停止中です。管理者に連絡してね。";
  if (a.member) return "このアカウントの権限（role）が正しくありません。管理者に連絡してね。";
  return `このアカウントはまだアプリに登録されていません。管理者に連絡してね。（UID: ${a.user?.uid || "?"}）`;
}

function Dot({ on }) {
  return <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: on ? C.ok : C.sub, marginRight: 2 }} />;
}

export function NoMemberScreen({ user, member, error }) {
  const stopped = member && member.disabled;
  return (
    <div style={page}>
      <div style={box}>
        <Title />
        <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, padding: 16, color: C.ink, fontSize: 13, lineHeight: 1.8 }}>
          <div style={{ color: C.warn, fontWeight: 800, marginBottom: 6 }}>{stopped ? "このアカウントは停止中です" : "このアカウントはまだアプリに登録されていません"}</div>
          <div>{user?.email} でログインしています。管理者に連絡してね。</div>
          {error && <div style={{ color: C.ng, fontSize: 11, marginTop: 8 }}>読み込みエラー：{error}</div>}
        </div>
        <button onClick={() => signOutAll()} style={subBtn}>ログアウト</button>
      </div>
    </div>
  );
}
