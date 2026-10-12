import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { Empty, Spinner, useToast } from '../ui/ui.jsx';
import { NODE_ICON } from './SceneParts.jsx';
import { toEngineScene } from './previewGame.js';
import { analyzeGraph, reachableFrom, NODE_TYPES } from '../../../shared/graph.js';

function useScenes() {
  const { pid, tree } = useProject();
  const toast = useToast();
  const [items, setItems] = useState(null);
  useEffect(() => {
    api.get(`/projects/${pid}/scenes`).then((r) => setItems(r.items), (e) => toast.error(e));
  }, [pid, tree.scenes.length, toast]);
  return items;
}

async function createScene(ctx, nav, toast, nodeType = 'scene', folderKind = 'main', name = '新しいシーン') {
  try {
    const folderId = ctx.tree.folders.find((f) => f.kind === folderKind)?.id ?? null;
    const r = await api.post(`/projects/${ctx.pid}/scenes`, { name, nodeType, folderId, x: Math.random() * 400, y: Math.random() * 300 });
    await ctx.reloadTree();
    nav(`/p/${ctx.pid}/scene/${r.item.id}`);
  } catch (e) { toast.error(e); }
}

export function ScenarioList() {
  const ctx = useProject();
  const { pid, canEdit, project, tree } = ctx;
  const nav = useNavigate();
  const toast = useToast();
  const items = useScenes();
  const [q, setQ] = useState('');
  const analysis = useMemo(() => (items ? analyzeGraph(items.map(toEngineScene), project.settings.variables) : null), [items, project.settings.variables]);
  if (!items) return <Spinner />;
  const folderName = (id) => tree.folders.find((f) => f.id === id)?.name || '（最上位）';
  const list = items.filter((s) => !q || s.name.includes(q) || s.data.steps.some((x) => x.text?.includes(q)));
  return (
    <div className="pad">
      <div className="page-head">
        <h1>シナリオ</h1>
        <input className="search" placeholder="🔍 シーン名・本文を検索" value={q} onChange={(e) => setQ(e.target.value)} />
        {canEdit && <button className="btn btn-primary" onClick={() => createScene(ctx, nav, toast)}>＋ シーンを追加</button>}
        <Link className="btn" to={`/p/${pid}/graph`}>🔀 分岐図</Link>
      </div>
      <p className="muted small">シーン単位でセリフ・地の文・背景・立ち絵・BGM・演出・選択肢を編集します。左のフォルダから選ぶか、下の一覧から開いてください。</p>
      <table className="table">
        <thead><tr><th>シーン</th><th>種類</th><th className="hide-sm">フォルダ</th><th>セリフ</th><th className="hide-sm">選択肢</th><th>状態</th><th className="hide-sm">更新</th></tr></thead>
        <tbody>
          {list.map((s) => {
            const w = analysis.warnings.filter((x) => x.sceneId === s.id);
            return (
              <tr key={s.id} onClick={() => nav(`/p/${pid}/scene/${s.id}`)} className="clickable">
                <td>{NODE_ICON[s.nodeType]} <b>{s.name}</b><div className="small muted ellipsis">{s.data.steps.find((x) => x.type === 'text')?.text || ''}</div></td>
                <td>{NODE_TYPES[s.nodeType]}</td>
                <td className="hide-sm">{folderName(s.folderId)}</td>
                <td>{s.data.steps.filter((x) => x.type === 'text').length}</td>
                <td className="hide-sm">{s.data.choices.length || ''}</td>
                <td>{w.length ? <span className={w.some((x) => x.level === 'error') ? 'text-danger' : 'text-warn'} title={w.map((x) => x.message).join('\n')}>⚠ {w.length}</span> : <span className="text-ok">✓</span>}</td>
                <td className="hide-sm small">{fmtDate(s.updatedAt)}<br />{s.updatedByName}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function RoutesView() {
  const ctx = useProject();
  const { pid, canEdit, characters, tree } = ctx;
  const nav = useNavigate();
  const toast = useToast();
  const items = useScenes();
  if (!items) return <Spinner />;
  const eng = items.map(toEngineScene);
  const routes = items.filter((s) => s.nodeType === 'route');
  const endings = items.filter((s) => s.nodeType === 'ending');
  const routeFolder = tree.folders.find((f) => f.kind === 'route');
  const routeDocs = tree.documents.filter((d) => d.folder_id === routeFolder?.id);
  return (
    <div className="pad">
      <div className="page-head">
        <h1>個別ルート</h1>
        {canEdit && <button className="btn btn-primary" onClick={() => createScene(ctx, nav, toast, 'route', 'route', 'キャラクタールート')}>＋ ルートを追加</button>}
      </div>
      <p className="muted small">「キャラクタールート」ノードから先に進むシーンとエンディングを確認できます。ルートの入口は分岐図で選択肢や条件分岐からつなげてください。</p>
      {routes.length === 0 ? (
        <Empty icon="🌸" title="個別ルートはまだありません" action={canEdit && <button className="btn btn-primary" onClick={() => createScene(ctx, nav, toast, 'route', 'route', 'キャラクタールート')}>最初のルートを作る</button>}>
          キャラクターごとの個別ルートを作ると、ここでルート内のシーン数や到達できるエンディングを一覧できます。
        </Empty>
      ) : (
        <div className="route-grid">
          {routes.map((r) => {
            const reach = reachableFrom(eng, r.id);
            const c = characters.find((x) => x.id === r.data.routeCharacterId);
            const ends = endings.filter((e) => reach.has(e.id));
            return (
              <div key={r.id} className="route-card" style={{ borderColor: c?.data.color }}>
                <div className="route-title" style={{ color: c?.data.color }}>🌸 {r.name}</div>
                <div className="small">対象: {c?.name || '未設定'}</div>
                <div className="small">ルート内のシーン: {reach.size} ／ セリフ {[...reach].reduce((n, id) => n + (items.find((s) => s.id === id)?.data.steps.filter((x) => x.type === 'text').length || 0), 0)} 行</div>
                <div className="small">エンディング: {ends.map((e) => e.data.ending?.title || e.name).join('、') || <span className="text-warn">なし</span>}</div>
                <div className="row wrap">
                  <button className="btn btn-xs" onClick={() => nav(`/p/${pid}/scene/${r.id}`)}>本文を開く</button>
                  <button className="btn btn-xs" onClick={() => nav(`/p/${pid}/graph?focus=${r.id}`)}>分岐図で表示</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <h2>「個別ルート」フォルダの資料</h2>
      {routeDocs.length === 0 ? <p className="muted small">ルートのプロットなどは左の「個別ルート」フォルダに資料として追加できます。</p> : (
        <ul className="doc-list">{routeDocs.map((d) => <li key={d.id}><Link to={`/p/${pid}/doc/${d.id}`}>📄 {d.title}</Link></li>)}</ul>
      )}
    </div>
  );
}

/** 設定資料（world）・お気に入りのセリフ（quotes）フォルダの一覧 */
export function QuotesView({ kind }) {
  const { pid, canEdit, tree, reloadTree, characters } = useProject();
  const nav = useNavigate();
  const toast = useToast();
  const items = useScenes();
  const folder = tree.folders.find((f) => f.kind === kind);
  // サブフォルダも含める
  const ids = new Set();
  const collect = (id) => { ids.add(id); for (const f of tree.folders.filter((x) => x.parent_id === id)) collect(f.id); };
  if (folder) collect(folder.id);
  const docs = tree.documents.filter((d) => ids.has(d.folder_id));
  const create = async () => {
    try {
      const r = await api.post(`/projects/${pid}/documents`, { title: kind === 'quotes' ? '名セリフ集' : '新しい設定資料', folderId: folder?.id ?? null });
      await reloadTree();
      nav(`/p/${pid}/doc/${r.item.id}`);
    } catch (e) { toast.error(e); }
  };
  const favs = [];
  if (kind === 'quotes' && items) {
    for (const s of items) s.data.steps.forEach((st, i) => { if (st.type === 'text' && st.fav) favs.push({ scene: s, st, i }); });
  }
  const title = kind === 'quotes' ? 'お気に入りのセリフ' : '設定資料';
  return (
    <div className="pad">
      <div className="page-head">
        <h1>{title}</h1>
        {canEdit && <button className="btn btn-primary" onClick={create}>＋ 資料を追加</button>}
      </div>
      {kind === 'quotes' && (
        <>
          <h2>シナリオで★を付けたセリフ（{favs.length}）</h2>
          {!items ? <Spinner /> : favs.length === 0 ? <p className="muted small">シーン編集画面でセリフの ☆ を押すと、ここに集まります。</p> : (
            <div className="quotes">
              {favs.map(({ scene, st, i }) => {
                const c = characters.find((x) => x.id === st.characterId);
                return (
                  <Link key={st.id} to={`/p/${pid}/scene/${scene.id}`} className="quote">
                    <div className="quote-text">「{st.text}」</div>
                    <div className="small"><b style={{ color: c?.data.color }}>{c?.name || st.speaker || '地の文'}</b> — {scene.name}（{i + 1}行目）</div>
                  </Link>
                );
              })}
            </div>
          )}
        </>
      )}
      <h2>{kind === 'quotes' ? '「お気に入りのセリフ」フォルダの資料' : `「${folder?.name || '世界観・設定'}」フォルダの資料`}（{docs.length}）</h2>
      {docs.length === 0 ? (
        <Empty icon={kind === 'quotes' ? '⭐' : '📖'} title="資料がまだありません" action={canEdit && <button className="btn btn-primary" onClick={create}>資料を作成</button>}>
          {kind === 'quotes' ? '印象的なセリフや、使いたいフレーズのメモを残しておけます。' : '世界観、用語、年表、舞台設定などを自由に書き留めましょう。フォルダやサブフォルダで整理できます。'}
        </Empty>
      ) : (
        <div className="doc-cards">
          {docs.map((d) => (
            <Link key={d.id} to={`/p/${pid}/doc/${d.id}`} className="doc-card">
              <div className="doc-card-title">📄 {d.title}</div>
              <div className="small muted">{tree.folders.find((f) => f.id === d.folder_id)?.name} ・ 更新 {fmtDate(d.updated_at)}</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
