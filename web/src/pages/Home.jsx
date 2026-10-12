import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, upload, fmtDate, assetUrl } from '../api.js';
import { useAuth } from '../authContext.js';
import { Modal, Field, Empty, Spinner, ErrorBox, useAsync, useToast, useConfirm, ProgressBar } from '../ui/ui.jsx';

export function AccountMenu() {
  const { user, logout, setUser } = useAuth();
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState(false);
  return (
    <div className="account">
      <button className="account-btn" onClick={() => setOpen(!open)} aria-haspopup="menu">
        <span className="avatar">{user?.name?.[0] || '?'}</span>
        <span className="hide-sm">{user?.name}</span>
      </button>
      {open && (
        <div className="menu" onMouseLeave={() => setOpen(false)} role="menu">
          <div className="menu-head">{user?.email}</div>
          <button onClick={() => { setModal(true); setOpen(false); }}>アカウント設定</button>
          <button onClick={logout}>ログアウト</button>
        </div>
      )}
      {modal && <AccountModal user={user} onClose={() => setModal(false)} onUser={setUser} />}
    </div>
  );
}

function AccountModal({ user, onClose, onUser }) {
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [error, setError] = useState(null);
  const saveName = async () => {
    try {
      const r = await api.patch('/auth/me', { name });
      onUser(r.user);
      toast.ok('表示名を変更しました');
    } catch (e) { setError(e); }
  };
  const savePw = async () => {
    try {
      await api.post('/auth/password', pw);
      setPw({ current: '', next: '' });
      toast.ok('パスワードを変更しました（他の端末のログインは解除されました）');
    } catch (e) { setError(e); }
  };
  return (
    <Modal title="アカウント設定" onClose={onClose}>
      <ErrorBox error={error} />
      <Field label="表示名"><div className="row"><input value={name} onChange={(e) => setName(e.target.value)} /><button className="btn" onClick={saveName}>変更</button></div></Field>
      <hr />
      <Field label="現在のパスワード"><input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
      <Field label="新しいパスワード（8文字以上）"><input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
      <button className="btn" onClick={savePw} disabled={!pw.current || pw.next.length < 8}>パスワードを変更</button>
    </Modal>
  );
}

export default function HomePage() {
  const nav = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const projects = useAsync(() => api.get('/projects').then((r) => r.projects), []);
  const invites = useAsync(() => api.get('/my-invites').then((r) => r.invites), []);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(null);
  const fileRef = useRef(null);

  const duplicate = async (p) => {
    try {
      const r = await api.post(`/projects/${p.id}/duplicate`);
      toast.ok(`「${r.project.title}」を作成しました`);
      projects.reload();
    } catch (e) { toast.error(e); }
  };
  const remove = async (p) => {
    const ok = await confirm({
      title: '作品の削除',
      message: <>「{p.title}」を削除します。設定資料・シナリオ・素材・公開ページなど、作品のすべてのデータが削除され、元に戻せません。<br />必要に応じて先に「設定」画面からバックアップ（エクスポート）を取ってください。</>,
      okLabel: '完全に削除する',
      danger: true,
      typeToConfirm: p.title,
    });
    if (!ok) return;
    try {
      await api.del(`/projects/${p.id}`, { confirmTitle: p.title });
      toast.ok('作品を削除しました');
      projects.reload();
    } catch (e) { toast.error(e); }
  };
  const doImport = async (file) => {
    if (!file) return;
    setImporting(0);
    try {
      const r = await upload('/projects/import', file, {}, { onProgress: setImporting });
      toast.ok(`「${r.project.title}」として復元しました`);
      projects.reload();
    } catch (e) { toast.error(e); }
    finally { setImporting(null); fileRef.current.value = ''; }
  };
  const acceptInvite = async (i, accept) => {
    try {
      if (accept) {
        const r = await api.post(`/my-invites/${i.id}/accept`);
        nav(`/p/${r.projectId}`);
      } else {
        await api.post(`/my-invites/${i.id}/decline`);
        invites.reload();
      }
    } catch (e) { toast.error(e); }
  };

  return (
    <div className="home">
      <header className="topbar">
        <Link to="/" className="brand"><img src="/favicon.svg" alt="" width="28" height="28" /><span>Novel Game Studio</span></Link>
        <div className="spacer" />
        <AccountMenu />
      </header>
      <main className="home-main">
        {invites.data?.length > 0 && (
          <section className="invites">
            <h2>届いている招待</h2>
            {invites.data.map((i) => (
              <div key={i.id} className="invite-row">
                <span><b>{i.invitedByName}</b> さんから「<b>{i.projectTitle}</b>」に{i.roleLabel}として招待されています</span>
                <span className="row">
                  <button className="btn btn-primary btn-sm" onClick={() => acceptInvite(i, true)}>参加する</button>
                  <button className="btn btn-sm" onClick={() => acceptInvite(i, false)}>辞退</button>
                </span>
              </div>
            ))}
          </section>
        )}
        <div className="home-head">
          <h1>作品一覧</h1>
          <div className="row wrap">
            <button className="btn" onClick={() => fileRef.current.click()} disabled={importing !== null}>バックアップから復元</button>
            <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => doImport(e.target.files[0])} />
            <button className="btn btn-primary" onClick={() => setCreating(true)}>＋ 新しい作品</button>
          </div>
        </div>
        {importing !== null && <div className="pad-sm"><span>復元中…</span><ProgressBar value={importing} /></div>}
        <ErrorBox error={projects.error} onRetry={projects.reload} />
        {projects.loading && !projects.data ? <Spinner /> : projects.data?.length === 0 ? (
          <Empty icon="📚" title="まだ作品がありません" action={<button className="btn btn-primary" onClick={() => setCreating(true)}>最初の作品を作る</button>}>
            「新しい作品」から作品を作成すると、設定資料やキャラクター、シナリオの制作を始められます。<br />招待を受けた作品は、招待の受諾後にここに表示されます。
          </Empty>
        ) : (
          <div className="project-grid">
            {projects.data?.map((p) => <ProjectCard key={p.id} p={p} onOpen={() => nav(`/p/${p.id}`)} onDuplicate={() => duplicate(p)} onDelete={() => remove(p)} onEdit={() => nav(`/p/${p.id}/settings`)} />)}
          </div>
        )}
      </main>
      {creating && <NewProjectModal onClose={() => setCreating(false)} onCreated={(p) => nav(`/p/${p.id}`)} />}
    </div>
  );
}

function ProjectCard({ p, onOpen, onDuplicate, onDelete, onEdit }) {
  const [menu, setMenu] = useState(false);
  const thumb = p.thumbnailAssetId ? assetUrl(p.id, { id: p.thumbnailAssetId, updatedAt: p.updatedAt }) : null;
  return (
    <div className="project-card" onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <div className="project-thumb" style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}>
        {!thumb && <span>{p.title.slice(0, 2)}</span>}
        <span className={`badge ${p.visibility === 'public' ? 'badge-public' : 'badge-private'}`}>{p.visibility === 'public' ? '公開中' : '非公開'}</span>
      </div>
      <div className="project-info">
        <div className="project-title">{p.title}</div>
        {p.genre && <div className="chip">{p.genre}</div>}
        <div className="project-synopsis">{p.synopsis || <span className="muted">あらすじ未設定</span>}</div>
        <div className="project-meta">
          <span title={p.members.map((m) => m.name).join('、')}>👥 {p.members.length}人（{p.members.slice(0, 3).map((m) => m.name).join('、')}{p.members.length > 3 ? '…' : ''}）</span>
          <span>あなた: {p.roleLabel}</span>
          <span>更新: {fmtDate(p.updatedAt)}</span>
        </div>
      </div>
      <div className="card-menu" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="メニュー">⋯</button>
        {menu && (
          <div className="menu" onMouseLeave={() => setMenu(false)}>
            <button onClick={onOpen}>開く</button>
            {p.role === 'admin' && <button onClick={onEdit}>作品情報を編集</button>}
            {p.role !== 'viewer' && <button onClick={() => { setMenu(false); onDuplicate(); }}>複製</button>}
            {p.role === 'admin' && <button className="danger" onClick={() => { setMenu(false); onDelete(); }}>削除…</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function NewProjectModal({ onClose, onCreated }) {
  const [f, setF] = useState({ title: '', genre: '', synopsis: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post('/projects', f);
      onCreated(r.project);
    } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <Modal title="新しい作品" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <Field label="作品タイトル（必須）"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={100} required autoFocus /></Field>
        <Field label="ジャンル"><input value={f.genre} onChange={(e) => setF({ ...f, genre: e.target.value })} placeholder="例: 学園恋愛、ファンタジー" maxLength={50} /></Field>
        <Field label="あらすじ"><textarea rows={4} value={f.synopsis} onChange={(e) => setF({ ...f, synopsis: e.target.value })} /></Field>
        <p className="muted small">作成すると、初期フォルダ（世界観・設定／メインストーリー／個別ルート／キャラクター設定／お気に入りのセリフ／素材）と、開始ノード・最初のシーンが用意されます。</p>
        <div className="modal-foot-inline">
          <button type="button" className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn btn-primary" disabled={busy}>作成</button>
        </div>
      </form>
    </Modal>
  );
}
