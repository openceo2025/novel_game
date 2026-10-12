import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, Handle, Position, useReactFlow, applyNodeChanges } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { api } from '../api.js';
import { useProject } from './context.js';
import { Spinner, ErrorBox, useToast, useConfirm } from '../ui/ui.jsx';
import { SceneEndEditor, NodeTypeSelect, NODE_ICON } from './SceneParts.jsx';
import { toEngineScene } from './previewGame.js';
import { sceneEdges, analyzeGraph, shortestPath, NODE_TYPES, reachableFrom } from '../../../shared/graph.js';

const NODE_COLORS = { start: '#2f9e44', scene: '#5b6ee1', choice: '#e8590c', route: '#d6336c', ending: '#7048e8' };

function SceneNode({ data, selected }) {
  const { scene, warn, onPath, dim } = data;
  const edges = sceneEdges(toEngineScene(scene));
  const firstText = scene.data.steps.find((s) => s.type === 'text')?.text;
  return (
    <div className={`gnode ${selected ? 'selected' : ''} ${onPath ? 'onpath' : ''} ${dim ? 'dim' : ''}`} style={{ '--c': NODE_COLORS[scene.nodeType] }}>
      {scene.nodeType !== 'start' && <Handle type="target" position={Position.Left} id="in" className="ghandle-in" />}
      <div className="gnode-head">
        <span>{NODE_ICON[scene.nodeType]} {NODE_TYPES[scene.nodeType]}</span>
        {warn > 0 && <span className="gnode-warn" title="警告があります">⚠{warn}</span>}
      </div>
      <div className="gnode-name">{scene.name}</div>
      {firstText && <div className="gnode-text">{firstText.slice(0, 40)}</div>}
      {scene.nodeType === 'ending' && <div className="gnode-text">🏁 {scene.data.ending?.title || scene.name}</div>}
      <div className="gnode-outs">
        {edges.map((e) => (
          <div key={e.handle} className={`gnode-out gnode-out-${e.kind} ${e.target ? '' : 'unlinked'}`}>
            <span className="gnode-out-label">{e.kind === 'choice' ? '▸ ' : e.kind === 'branch' ? '◇ ' : ''}{e.label}</span>
            <Handle type="source" position={Position.Right} id={e.handle} className={`ghandle ghandle-${e.kind}`} />
          </div>
        ))}
      </div>
    </div>
  );
}
const nodeTypes = { scene: SceneNode };

export default function BranchGraph() {
  return (
    <ReactFlowProvider>
      <GraphInner />
    </ReactFlowProvider>
  );
}

function GraphInner() {
  const { pid, canEdit, project, characters, tree, reloadTree, setMobilePane } = useProject();
  const nav = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const [sp] = useSearchParams();
  const rf = useReactFlow();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(sp.get('focus'));
  const [path, setPath] = useState(null);
  const [nodes, setNodes] = useState([]);
  const pending = useRef(new Map());
  const itemsRef = useRef(null);
  itemsRef.current = items;
  const variables = project.settings.variables || [];

  const load = useCallback(() => api.get(`/projects/${pid}/scenes`).then((r) => setItems(r.items), setError), [pid]);
  useEffect(() => { load(); }, [load]);
  // 他の画面で追加・削除されたシーンを反映
  useEffect(() => { if (items && tree.scenes.length !== items.length) load(); }, [tree.scenes.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const engineScenes = useMemo(() => (items || []).map(toEngineScene), [items]);
  const analysis = useMemo(() => analyzeGraph(engineScenes, variables), [engineScenes, variables]);
  const warnCount = useMemo(() => {
    const m = {};
    for (const w of analysis.warnings) if (w.sceneId) m[w.sceneId] = (m[w.sceneId] || 0) + 1;
    return m;
  }, [analysis]);
  const pathSet = useMemo(() => new Set(path || []), [path]);
  const pathEdges = useMemo(() => {
    const s = new Set();
    if (path) for (let i = 0; i < path.length - 1; i++) s.add(`${path[i]}>${path[i + 1]}`);
    return s;
  }, [path]);

  // ノード（ドラッグ中の位置はローカルで管理）
  useEffect(() => {
    if (!items) return;
    setNodes((prev) => {
      const pos = new Map(prev.map((n) => [n.id, n.position]));
      const measured = new Map(prev.map((n) => [n.id, n.measured]));
      return items.map((s) => ({
        // 計測済みのサイズを引き継ぎ、データ更新のたびに接続線が消えないようにする
        ...(measured.get(s.id) ? { measured: measured.get(s.id) } : {}),
        id: s.id,
        type: 'scene',
        position: pos.get(s.id) && pending.current.has(`pos:${s.id}`) ? pos.get(s.id) : { x: s.x, y: s.y },
        data: { scene: s, warn: warnCount[s.id] || 0, onPath: pathSet.has(s.id), dim: path && !pathSet.has(s.id) },
        selected: s.id === selected,
        deletable: false,
      }));
    });
  }, [items, warnCount, pathSet, path, selected]);

  const edges = useMemo(() => {
    const out = [];
    for (const s of engineScenes) {
      for (const e of sceneEdges(s)) {
        if (!e.target || !items.some((x) => x.id === e.target)) continue;
        const on = pathEdges.has(`${s.id}>${e.target}`);
        out.push({
          id: `${s.id}|${e.handle}`,
          source: s.id,
          sourceHandle: e.handle,
          target: e.target,
          targetHandle: 'in',
          label: e.kind === 'next' ? undefined : e.label.slice(0, 16),
          animated: on,
          className: `gedge gedge-${e.kind} ${on ? 'onpath' : ''} ${path && !on ? 'dim' : ''}`,
          style: { stroke: on ? '#f59f00' : e.kind === 'choice' ? '#e8590c' : e.kind === 'branch' ? '#d6336c' : '#868e96', strokeWidth: on ? 3 : 1.6, strokeDasharray: e.kind === 'branch' ? '6 4' : undefined },
          deletable: canEdit,
        });
      }
    }
    return out;
  }, [engineScenes, items, pathEdges, path, canEdit]);

  // フォーカス指定があれば中央に表示
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !items || !nodes.length) return;
    focused.current = true;
    const f = sp.get('focus') && items.find((s) => s.id === sp.get('focus'));
    setTimeout(() => (f ? rf.setCenter(f.x + 110, f.y + 60, { zoom: 1, duration: 300 }) : rf.fitView({ padding: 0.2, duration: 300 })), 50);
  }, [items, nodes.length, rf, sp]);

  /** シーンの更新（ローカル即時反映＋少し待ってから保存。競合時は再読み込み） */
  const updateScene = useCallback((id, mutate, { immediate = false } = {}) => {
    setItems((list) => list.map((s) => (s.id === id ? mutate(structuredClone(s)) : s)));
    const key = `scene:${id}`;
    clearTimeout(pending.current.get(key));
    pending.current.set(key, setTimeout(async () => {
      pending.current.delete(key);
      const s = itemsRef.current.find((x) => x.id === id);
      if (!s) return;
      try {
        const r = await api.put(`/projects/${pid}/scenes/${id}`, { version: s.version, name: s.name, nodeType: s.nodeType, data: s.data });
        setItems((list) => list.map((x) => (x.id === id ? { ...x, version: r.item.version, updatedAt: r.item.updatedAt } : x)));
        if (r.item.name !== tree.scenes.find((t) => t.id === id)?.name || r.item.nodeType !== tree.scenes.find((t) => t.id === id)?.node_type) reloadTree();
      } catch (e) {
        if (e.status === 409) toast.error('他のメンバーがこのシーンを更新していたため、最新の内容を読み込み直しました。もう一度操作してください');
        else toast.error(e);
        load();
      }
    }, immediate ? 0 : 700));
  }, [pid, toast, load, tree.scenes, reloadTree]);

  const setTarget = (sceneId, handle, target) => updateScene(sceneId, (s) => {
    if (handle === 'next') s.data.next = target;
    else if (handle.startsWith('choice:')) s.data.choices = s.data.choices.map((c) => (c.id === handle.slice(7) ? { ...c, target } : c));
    else if (handle.startsWith('branch:')) s.data.branches = s.data.branches.map((b) => (b.id === handle.slice(7) ? { ...b, target } : b));
    return s;
  }, { immediate: true });

  const onConnect = useCallback((c) => {
    if (!canEdit) return;
    if (c.source === c.target && c.sourceHandle === 'next') return;
    setTarget(c.source, c.sourceHandle, c.target);
  }, [canEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  const onEdgesDelete = useCallback((eds) => {
    for (const e of eds) setTarget(e.source, e.sourceHandle, null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onNodesChange = useCallback((changes) => setNodes((n) => applyNodeChanges(changes.filter((c) => c.type !== 'remove'), n)), []);
  const onNodeDragStop = useCallback(async (_e, node, dragged) => {
    if (!canEdit) return;
    for (const n of dragged?.length ? dragged : [node]) {
      const x = Math.round(n.position.x), y = Math.round(n.position.y);
      pending.current.set(`pos:${n.id}`, true);
      setItems((list) => list.map((s) => (s.id === n.id ? { ...s, x, y } : s)));
      try { await api.patch(`/projects/${pid}/scenes/${n.id}/position`, { x, y }); }
      catch (e) { toast.error(e); }
      finally { pending.current.delete(`pos:${n.id}`); }
    }
  }, [canEdit, pid, toast]);

  const addNode = async (nodeType) => {
    const center = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const folderKind = nodeType === 'route' ? 'route' : 'main';
    const folderId = tree.folders.find((f) => f.kind === folderKind)?.id ?? null;
    const name = { scene: '新しいシーン', choice: '選択肢', route: 'キャラクタールート', ending: 'エンディング' }[nodeType];
    try {
      const r = await api.post(`/projects/${pid}/scenes`, { name, nodeType, folderId, x: Math.round(center.x - 100), y: Math.round(center.y - 50), data: nodeType === 'ending' ? { ending: { title: '', kind: 'normal' } } : undefined });
      setItems((list) => [...list, r.item]);
      setSelected(r.item.id);
      reloadTree();
    } catch (e) { toast.error(e); }
  };

  const removeNode = async (s) => {
    if (s.nodeType === 'start') return toast.error('開始ノードは削除できません');
    if (!(await confirm({ title: 'ノードの削除', message: `「${s.name}」を削除します。シナリオ本文も削除され、このシーンへの接続はすべて解除されます（編集履歴の「削除した項目」から復元可能）。`, okLabel: '削除', danger: true }))) return;
    try {
      await api.del(`/projects/${pid}/scenes/${s.id}`);
      setSelected(null);
      await load();
      reloadTree();
    } catch (e) { toast.error(e); }
  };

  /** 開始ノードからの深さで段組みにする簡易自動整列 */
  const autoLayout = async () => {
    if (!(await confirm({ title: '自動整列', message: '開始ノードからの順序に沿って、全ノードの位置を並べ直します。よろしいですか？', okLabel: '整列する' }))) return;
    const depth = new Map();
    const start = items.find((s) => s.nodeType === 'start');
    const q = start ? [[start.id, 0]] : [];
    while (q.length) {
      const [id, d] = q.shift();
      if (depth.has(id)) continue;
      depth.set(id, d);
      const s = engineScenes.find((x) => x.id === id);
      for (const e of sceneEdges(s)) if (e.target && !depth.has(e.target)) q.push([e.target, d + 1]);
    }
    const maxD = Math.max(0, ...depth.values());
    const cols = new Map();
    const placed = items.map((s) => {
      const d = depth.has(s.id) ? depth.get(s.id) : maxD + 1;
      const row = cols.get(d) || 0;
      cols.set(d, row + 1);
      return { ...s, x: d * 300, y: row * 190 };
    });
    setItems(placed);
    try {
      await Promise.all(placed.map((s) => api.patch(`/projects/${pid}/scenes/${s.id}/position`, { x: s.x, y: s.y })));
      setTimeout(() => rf.fitView({ padding: 0.2, duration: 300 }), 50);
    } catch (e) { toast.error(e); }
  };

  const focusScene = (id) => {
    const s = items.find((x) => x.id === id);
    if (!s) return;
    setSelected(id);
    rf.setCenter(s.x + 110, s.y + 60, { zoom: 1.1, duration: 300 });
    setMobilePane('main');
  };

  if (error) return <div className="pad"><ErrorBox error={error} onRetry={load} /></div>;
  if (!items) return <Spinner />;
  const sel = items.find((s) => s.id === selected);
  const startId = items.find((s) => s.nodeType === 'start')?.id;
  const reach = reachableFrom(engineScenes, startId);
  const endings = items.filter((s) => s.nodeType === 'ending');
  const routes = items.filter((s) => s.nodeType === 'route');

  return (
    <div className="graph-layout">
      <div className="graph-canvas">
        <div className="graph-toolbar">
          {canEdit && (
            <>
              <span className="muted small hide-sm">ノード追加:</span>
              {['scene', 'choice', 'route', 'ending'].map((t) => <button key={t} className="btn btn-xs" onClick={() => addNode(t)}>{NODE_ICON[t]} {NODE_TYPES[t]}</button>)}
              <button className="btn btn-xs" onClick={autoLayout}>⇄ 自動整列</button>
            </>
          )}
          {path && <button className="btn btn-xs btn-primary" onClick={() => setPath(null)}>経路表示を解除</button>}
        </div>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          onEdgesDelete={onEdgesDelete}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={(_e, n) => setSelected(n.id)}
          onNodeDoubleClick={(_e, n) => nav(`/p/${pid}/scene/${n.id}`)}
          onPaneClick={() => setSelected(null)}
          nodesDraggable={canEdit}
          nodesConnectable={canEdit}
          edgesFocusable={canEdit}
          deleteKeyCode={canEdit ? ['Delete', 'Backspace'] : null}
          minZoom={0.15}
          proOptions={{ hideAttribution: true }}
          fitView
        >
          <Background gap={20} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={(n) => NODE_COLORS[n.data.scene.nodeType]} className="hide-sm" />
        </ReactFlow>
        <div className="graph-help small">ノードの右側の●から別ノードの左側へドラッグで接続 ／ 接続線を選択して Delete で解除 ／ ダブルクリックでシナリオ本文を開く</div>
      </div>
      <aside className="editor-detail graph-side">
        {sel ? (
          <div>
            <div className="row">
              <h3 className="grow">{NODE_ICON[sel.nodeType]} ノードの設定</h3>
              <button className="icon-btn" onClick={() => setSelected(null)} aria-label="選択解除">✕</button>
            </div>
            <input className="title-input title-input-sm" value={sel.name} onChange={(e) => updateScene(sel.id, (s) => ({ ...s, name: e.target.value }))} readOnly={!canEdit} aria-label="シーン名" />
            <NodeTypeSelect value={sel.nodeType} onChange={(v) => updateScene(sel.id, (s) => ({ ...s, nodeType: v }))} disabled={!canEdit} />
            <div className="row wrap gap-sm">
              <button className="btn btn-sm btn-primary" onClick={() => nav(`/p/${pid}/scene/${sel.id}`)}>📝 シナリオ本文を開く</button>
              {sel.nodeType === 'ending' && <button className="btn btn-sm" onClick={() => setPath(shortestPath(engineScenes, startId, sel.id))}>経路を表示</button>}
              {canEdit && sel.nodeType !== 'start' && <button className="btn btn-sm btn-danger-ghost" onClick={() => removeNode(sel)}>削除</button>}
            </div>
            <p className="muted small">セリフ {sel.data.steps.filter((s) => s.type === 'text').length} 行{!reach.has(sel.id) && sel.nodeType !== 'start' ? ' ・ ⚠ 開始から到達できません' : ''}</p>
            <SceneEndEditor sceneId={sel.id} nodeType={sel.nodeType} data={sel.data} setData={(patch) => updateScene(sel.id, (s) => ({ ...s, data: { ...s.data, ...patch } }))} scenes={engineScenes} variables={variables} characters={characters} disabled={!canEdit} />
            {analysis.warnings.filter((w) => w.sceneId === sel.id).map((w, i) => <div key={i} className={`warn warn-${w.level}`}>{w.message}</div>)}
          </div>
        ) : (
          <>
            <h3>構造チェック</h3>
            {analysis.warnings.length === 0 ? <div className="ok-box">✓ 問題は見つかりませんでした</div> : (
              <div className="warn-list">
                {analysis.warnings.map((w, i) => (
                  <button key={i} className={`warn warn-${w.level} warn-btn`} onClick={() => w.sceneId && focusScene(w.sceneId)}>{w.level === 'error' ? '⛔' : '⚠'} {w.message}</button>
                ))}
              </div>
            )}
            <h3>エンディング（{endings.length}）</h3>
            {endings.length === 0 && <p className="muted small">エンディングノードを追加してください。</p>}
            {endings.map((e) => (
              <div key={e.id} className="end-row">
                <span className={reach.has(e.id) ? '' : 'text-danger'}>🏁 {e.data.ending?.title || e.name}{reach.has(e.id) ? '' : '（到達不能）'}</span>
                {reach.has(e.id) && <button className="btn btn-xs" onClick={() => { setPath(shortestPath(engineScenes, startId, e.id)); focusScene(e.id); }}>経路</button>}
              </div>
            ))}
            {routes.length > 0 && (
              <>
                <h3>キャラクタールート（{routes.length}）</h3>
                {routes.map((r) => {
                  const rs = reachableFrom(engineScenes, r.id);
                  const ends = endings.filter((e) => rs.has(e.id));
                  return (
                    <div key={r.id} className="end-row">
                      <button className="link-btn" onClick={() => focusScene(r.id)}>🌸 {r.name}{r.data.routeCharacterId ? `（${characters.find((c) => c.id === r.data.routeCharacterId)?.name || '?'}）` : ''}</button>
                      <span className="small muted">→ {ends.map((e) => e.data.ending?.title || e.name).join('、') || 'エンディングなし'}</span>
                    </div>
                  );
                })}
              </>
            )}
            <div className="info-box small">
              <b>凡例</b>：<span style={{ color: '#e8590c' }}>━ 選択肢</span>　<span style={{ color: '#d6336c' }}>┅ 条件分岐</span>　<span style={{ color: '#868e96' }}>━ 次へ</span><br />
              分岐図の変更はシナリオデータに直接保存されるため、図とゲームの内容が食い違うことはありません。
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
