import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { ProjectCtx, STATUS_LABEL, useProject } from './context.js';
import { Spinner, ErrorBox, ErrorBoundary, useToast } from '../ui/ui.jsx';
import { AccountMenu } from '../pages/Home.jsx';
import Sidebar from './Sidebar.jsx';
import Player from '../game/Player.jsx';
import Overview from './Overview.jsx';
import DocumentEditor from './DocumentEditor.jsx';
import CharacterEditor, { CharacterList } from './Characters.jsx';
import SceneEditor from './SceneEditor.jsx';
import { ScenarioList, RoutesView, QuotesView } from './Lists.jsx';
import Assets from './Assets.jsx';
import Members from './Members.jsx';
import History from './History.jsx';
import Settings from './Settings.jsx';
import Publish from './Publish.jsx';

const BranchGraph = lazy(() => import('./BranchGraph.jsx'));

export const NAV = [
  { to: '', label: '概要', icon: '🏠', end: true },
  { to: 'worldbook', label: '設定資料', icon: '📖', folderKind: 'world' },
  { to: 'characters', label: 'キャラクター', icon: '👤' },
  { to: 'scenario', label: 'シナリオ', icon: '🎬' },
  { to: 'routes', label: '個別ルート', icon: '🌸' },
  { to: 'graph', label: '分岐図', icon: '🔀' },
  { to: 'quotes', label: 'お気に入りのセリフ', icon: '⭐' },
  { to: 'assets', label: '素材・BGM', icon: '🖼' },
  { to: 'preview', label: 'プレビュー', icon: '▶' },
  { to: 'publish', label: '公開設定', icon: '🌐' },
  { to: 'members', label: 'メンバー・権限', icon: '👥' },
  { to: 'history', label: '編集履歴', icon: '🕘' },
  { to: 'settings', label: '作品設定', icon: '⚙' },
];

export default function Workspace() {
  const { pid } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);
  const [tree, setTree] = useState(null);
  const [assets, setAssets] = useState([]);
  const [characters, setCharacters] = useState([]);
  const [save, setSave] = useState({ status: 'idle', message: '' });
  const [preview, setPreview] = useState(null);
  const [mobilePane, setMobilePane] = useState('main');
  const [online, setOnline] = useState(navigator.onLine);
  const since = useRef(Date.now());

  const reloadProject = useCallback(() => api.get(`/projects/${pid}`).then((r) => { setProject(r.project); document.title = `${r.project.title} - Novel Game Studio`; return r.project; }), [pid]);
  const reloadTree = useCallback(() => api.get(`/projects/${pid}/tree`).then(setTree).catch((e) => toast.error(e)), [pid, toast]);
  const reloadAssets = useCallback(() => api.get(`/projects/${pid}/assets`).then((r) => setAssets(r.items)).catch((e) => toast.error(e)), [pid, toast]);
  const reloadCharacters = useCallback(() => api.get(`/projects/${pid}/characters`).then((r) => setCharacters(r.items)).catch((e) => toast.error(e)), [pid, toast]);

  useEffect(() => {
    setError(null);
    reloadProject().then(() => Promise.all([reloadTree(), reloadAssets(), reloadCharacters()])).catch(setError);
  }, [reloadProject, reloadTree, reloadAssets, reloadCharacters]);

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // 他メンバーの変更を定期的に確認して通知・一覧を更新
  useEffect(() => {
    if (!project) return;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await api.get(`/projects/${pid}/changes?since=${since.current}`);
        since.current = r.now;
        if (r.changes.length) {
          const c = r.changes[0];
          toast.info(`${c.userName}さん: ${c.action}「${c.label}」${r.changes.length > 1 ? ` ほか${r.changes.length - 1}件` : ''}`);
          reloadTree();
          reloadAssets();
          reloadCharacters();
        }
      } catch (e) {
        if (e.status === 404) { toast.error('この作品へのアクセス権がなくなりました'); nav('/'); }
      }
    }, 15000);
    return () => clearInterval(t);
  }, [project, pid, toast, reloadTree, reloadAssets, reloadCharacters, nav]);

  // 画面遷移したらスマホではメイン表示に戻す
  useEffect(() => { setMobilePane('main'); }, [loc.pathname]);

  const setSaveStatus = useCallback((status, message = '') => setSave({ status, message }), []);
  const openPreview = useCallback(async (startAt) => {
    try {
      const r = await api.get(`/projects/${pid}/game`);
      setPreview({ game: r.game, startAt });
    } catch (e) { toast.error(e); }
  }, [pid, toast]);

  const ctx = useMemo(() => project && ({
    pid, project, setProject, reloadProject,
    role: project.role, canEdit: project.role !== 'viewer', isAdmin: project.role === 'admin',
    tree, reloadTree, assets, reloadAssets, setAssets, characters, reloadCharacters,
    setSaveStatus, openPreview, setMobilePane,
  }), [pid, project, reloadProject, tree, reloadTree, assets, reloadAssets, characters, reloadCharacters, setSaveStatus, openPreview]);

  if (error) return <div className="pad"><ErrorBox error={error} /><Link to="/">← 作品一覧へ</Link></div>;
  if (!ctx || !tree) return <Spinner />;

  const st = online ? save.status : 'offline';
  return (
    <ProjectCtx.Provider value={ctx}>
      <div className={`ws ws-pane-${mobilePane}`}>
        <header className="topbar ws-top">
          <Link to="/" className="icon-btn" title="作品一覧へ" aria-label="作品一覧へ">←</Link>
          <div className="ws-title">
            <div className="ws-title-text" title={project.title}>{project.title}</div>
            <div className="ws-sub">
              <span className={`role role-${project.role}`} title="この作品でのあなたの権限">{project.roleLabel}</span>
              <span className={`badge ${project.visibility === 'public' ? 'badge-public' : 'badge-private'}`}>{project.visibility === 'public' ? '公開中' : '非公開'}</span>
            </div>
          </div>
          <div className={`save-status save-${st}`} title={save.message || STATUS_LABEL[st]} aria-live="polite">
            <span className="dot" />{STATUS_LABEL[st] || (online ? '' : 'オフライン')}
          </div>
          <div className="spacer" />
          <div className="ws-actions">
            <button className="btn btn-sm" onClick={() => openPreview()}>▶ <span className="hide-sm">プレビュー</span></button>
            {ctx.isAdmin && <button className="btn btn-sm btn-primary" onClick={() => nav(`/p/${pid}/publish`)}>🌐 <span className="hide-sm">公開</span></button>}
            <button className="btn btn-sm hide-xs" onClick={() => nav(`/p/${pid}/members`)}>👥 <span className="hide-sm">メンバー</span></button>
          </div>
          <AccountMenu />
        </header>
        <div className="ws-body">
          <aside className="ws-side">
            <nav className="ws-nav">
              {NAV.map((n) => (
                <NavLink key={n.to} to={`/p/${pid}/${n.to}`} end={n.end} className={({ isActive }) => `ws-nav-item ${isActive ? 'active' : ''}`}>
                  <span className="ws-nav-icon">{n.icon}</span>{n.label}
                </NavLink>
              ))}
            </nav>
            <Sidebar />
          </aside>
          <main className="ws-main">
            <ErrorBoundary resetKey={loc.pathname}>
            <Suspense fallback={<Spinner />}>
              <Routes>
                <Route index element={<Overview />} />
                <Route path="worldbook" element={<QuotesView kind="world" />} />
                <Route path="doc/:id" element={<DocumentEditor />} />
                <Route path="characters" element={<CharacterList />} />
                <Route path="character/:id" element={<CharacterEditor />} />
                <Route path="scenario" element={<ScenarioList />} />
                <Route path="scene/:id" element={<SceneEditor />} />
                <Route path="routes" element={<RoutesView />} />
                <Route path="graph" element={<BranchGraph />} />
                <Route path="quotes" element={<QuotesView kind="quotes" />} />
                <Route path="assets" element={<Assets />} />
                <Route path="preview" element={<PreviewPage />} />
                <Route path="publish" element={<Publish />} />
                <Route path="members" element={<Members />} />
                <Route path="history" element={<History />} />
                <Route path="settings" element={<Settings />} />
                <Route path="*" element={<div className="pad">ページが見つかりません</div>} />
              </Routes>
            </Suspense>
            </ErrorBoundary>
          </main>
        </div>
        <nav className="ws-tabs" aria-label="表示切り替え">
          <button className={mobilePane === 'side' ? 'on' : ''} onClick={() => setMobilePane('side')}>☰<span>メニュー</span></button>
          <button className={mobilePane === 'main' ? 'on' : ''} onClick={() => setMobilePane('main')}>✎<span>編集</span></button>
          <button className={mobilePane === 'detail' ? 'on' : ''} onClick={() => setMobilePane('detail')}>ⓘ<span>詳細</span></button>
          <button onClick={() => openPreview()}>▶<span>プレビュー</span></button>
        </nav>
        {preview && (
          <div className="preview-modal">
            <Player game={preview.game} mode="preview" startAt={preview.startAt} onExit={() => setPreview(null)} exitLabel="プレビューを閉じる" />
          </div>
        )}
      </div>
    </ProjectCtx.Provider>
  );
}

function PreviewPage() {
  const { pid, openPreview } = useProject();
  return (
    <div className="pad page-narrow">
      <h1>ゲームプレビュー</h1>
      <p>制作中の最新データで、完成版に近い画面で実際にプレイできます。公開版には影響しません。</p>
      <div className="row wrap">
        <button className="btn btn-primary btn-lg" onClick={() => openPreview()}>▶ タイトル画面からプレイ</button>
        <Link className="btn" to={`/p/${pid}/graph`}>分岐図で経路を確認</Link>
      </div>
      <div className="info-box">
        <b>プレビューについて</b>
        <ul>
          <li>各シーンの編集画面にある「このシーンからプレイ」「この行からプレイ」で途中から確認できます。</li>
          <li>プレビューのセーブデータは、公開版とは別にこのブラウザに保存されます。</li>
          <li>音声はブラウザの仕様により、画面を一度クリック（タップ）した後に再生されます。</li>
        </ul>
      </div>
    </div>
  );
}

