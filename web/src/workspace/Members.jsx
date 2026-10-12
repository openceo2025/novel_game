import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useAuth } from '../authContext.js';
import { useProject } from './context.js';
import { Field, Spinner, ErrorBox, useAsync, useToast, useConfirm, copyText } from '../ui/ui.jsx';

const ROLE_DESC = {
  admin: '管理者：メンバーの招待・削除、権限変更、作品設定、全資料の編集、公開・公開停止',
  editor: '編集メンバー：設定資料・シナリオ・素材の編集、ゲームプレビュー',
  viewer: '閲覧メンバー：資料・シナリオの閲覧とプレビューのみ（編集不可）',
};

export default function Members() {
  const { pid, isAdmin, project, reloadProject } = useProject();
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const data = useAsync(() => api.get(`/projects/${pid}/members`), [pid]);
  const [form, setForm] = useState({ email: '', role: 'editor' });
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);

  const invite = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post(`/projects/${pid}/invites`, form);
      setLink({ url: r.link, email: form.email, mail: r.mail });
      setForm({ email: '', role: form.role });
      data.reload();
    } catch (err) { toast.error(err); }
    finally { setBusy(false); }
  };
  const changeRole = async (m, role) => {
    if (!(await confirm({ title: '権限の変更', message: `${m.name} さんの権限を「${{ admin: '管理者', editor: '編集メンバー', viewer: '閲覧メンバー' }[role]}」に変更しますか？`, okLabel: '変更する' }))) return data.reload();
    try {
      await api.patch(`/projects/${pid}/members/${m.id}`, { role });
      toast.ok('権限を変更しました');
      data.reload();
      if (m.id === user.id) reloadProject();
    } catch (e) { toast.error(e); data.reload(); }
  };
  const remove = async (m) => {
    const self = m.id === user.id;
    if (!(await confirm({ title: self ? '作品から脱退' : 'メンバーの削除', message: self ? 'この作品から脱退します。再び参加するには管理者からの招待が必要です。' : `${m.name} さんをこの作品のメンバーから外します。作品のデータや、${m.name} さんが作成した資料は削除されません。`, okLabel: self ? '脱退する' : '削除', danger: true }))) return;
    try {
      await api.del(`/projects/${pid}/members/${m.id}`);
      toast.ok(self ? '作品から脱退しました' : 'メンバーを削除しました');
      if (self) nav('/'); else data.reload();
    } catch (e) { toast.error(e); }
  };
  const revoke = async (i) => {
    if (!(await confirm({ title: '招待の取り消し', message: `${i.email} への招待を取り消します。送付済みのリンクは使えなくなります。`, okLabel: '取り消す', danger: true }))) return;
    try { await api.del(`/projects/${pid}/invites/${i.id}`); data.reload(); } catch (e) { toast.error(e); }
  };

  return (
    <div className="pad page-narrow">
      <h1>メンバー・権限管理</h1>
      <p className="muted small">権限は作品ごとに設定されます。招待されていないユーザーはこの作品にアクセスできません（サーバー側でも検証しています）。</p>
      <ErrorBox error={data.error} onRetry={data.reload} />
      {!data.data ? <Spinner /> : (
        <>
          <table className="table">
            <thead><tr><th>メンバー</th><th>権限</th><th className="hide-sm">参加日</th><th /></tr></thead>
            <tbody>
              {data.data.members.map((m) => (
                <tr key={m.id}>
                  <td><b>{m.name}</b>{m.id === user.id && <span className="chip">あなた</span>}{m.email && <div className="small muted">{m.email}</div>}</td>
                  <td>
                    {isAdmin ? (
                      <select value={m.role} onChange={(e) => changeRole(m, e.target.value)}>
                        <option value="admin">管理者</option><option value="editor">編集メンバー</option><option value="viewer">閲覧メンバー</option>
                      </select>
                    ) : <span className={`role role-${m.role}`}>{m.roleLabel}</span>}
                  </td>
                  <td className="hide-sm small">{fmtDate(m.created_at)}</td>
                  <td>{(isAdmin || m.id === user.id) && <button className="btn btn-xs btn-danger-ghost" onClick={() => remove(m)}>{m.id === user.id ? '脱退' : '削除'}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {isAdmin ? (
            <>
              <h2>メンバーを招待</h2>
              <form className="invite-form" onSubmit={invite}>
                <Field label="メールアドレス"><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required placeholder="member@example.com" /></Field>
                <Field label="権限">
                  <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    <option value="editor">編集メンバー</option><option value="viewer">閲覧メンバー</option><option value="admin">管理者</option>
                  </select>
                </Field>
                <button className="btn btn-primary" disabled={busy}>招待リンクを発行</button>
              </form>
              <p className="small muted">{ROLE_DESC[form.role]}</p>
              {!data.data.mailEnabled && <div className="info-box small">メール送信（SMTP）が未設定のため、招待メールは自動送信されません。発行された招待リンクをコピーして、チャットやメールで相手に送ってください。設定方法は README の「SMTP」を参照してください。</div>}
              {link && (
                <div className="invite-link">
                  <div><b>{link.email}</b> への招待リンク（7日間有効・このメールアドレスのアカウントでのみ受諾可能）</div>
                  <div className="row"><input readOnly value={link.url} onFocus={(e) => e.target.select()} className="grow" /><button className="btn" onClick={() => { copyText(link.url); toast.ok('コピーしました'); }}>コピー</button></div>
                  <div className="small">{link.mail?.sent ? '✓ 招待メールを送信しました' : `メールは送信されていません（${link.mail?.reason || 'SMTP未設定'}）`}</div>
                  <div className="small muted">セキュリティのため、このリンクはこの画面でのみ表示されます。</div>
                </div>
              )}
              <h2>招待中（{data.data.invites.length}）</h2>
              {data.data.invites.length === 0 ? <p className="muted small">未受諾の招待はありません。</p> : (
                <table className="table">
                  <tbody>
                    {data.data.invites.map((i) => (
                      <tr key={i.id}><td>{i.email}</td><td>{i.roleLabel}</td><td className="small hide-sm">期限 {fmtDate(i.expiresAt)}</td><td><button className="btn btn-xs btn-danger-ghost" onClick={() => revoke(i)}>取り消し</button></td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : (
            <div className="info-box small">メンバーの招待・権限変更は管理者のみ行えます。あなたの権限: <b>{project.roleLabel}</b></div>
          )}
          <h2>権限ごとにできること</h2>
          <ul className="small">{Object.values(ROLE_DESC).map((d) => <li key={d}>{d}</li>)}<li>プレイヤー：公開されたゲームのプレイのみ（ログイン不要・制作画面にはアクセス不可）</li></ul>
        </>
      )}
    </div>
  );
}
