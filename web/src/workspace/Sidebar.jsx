import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useProject } from './context.js';
import { useToast, useConfirm, Modal } from '../ui/ui.jsx';

const ICON = { document: '📄', character: '👤', scene: '🎬' };
const NODE_ICON = { start: '🚩', scene: '🎬', choice: '🔀', route: '🌸', ending: '🏁' };
const PATH = { document: 'doc', character: 'character', scene: 'scene' };
const API = { document: 'documents', character: 'characters', scene: 'scenes' };
const DEFAULT_NAME = { document: '新しい資料', character: '新しいキャラクター', scene: '新しいシーン' };

function loadOpen() {
  try { return JSON.parse(localStorage.getItem('ngs-tree-open') || '{}'); } catch { return {}; }
}

export default function Sidebar() {
  const { pid, tree, reloadTree, reloadCharacters, canEdit } = useProject();
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(loadOpen);
  const [drag, setDrag] = useState(null);
  const [dropAt, setDropAt] = useState(null);
  const [rename, setRename] = useState(null);
  const [moveItem, setMoveItem] = useState(null);
  const [filter, setFilter] = useState('');

  const toggle = (id, v) => {
    const next = { ...open, [id]: v ?? !open[id] };
    setOpen(next);
    try { localStorage.setItem('ngs-tree-open', JSON.stringify(next)); } catch {}
  };

  // フォルダごとの子要素（フォルダ＋項目）を sort 順に整理
  const children = useMemo(() => {
    const m = new Map();
    const add = (parent, x) => {
      const k = parent || 'root';
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(x);
    };
    for (const f of tree.folders) add(f.parent_id, { type: 'folder', id: f.id, name: f.name, sort: f.sort, kind: f.kind });
    for (const d of tree.documents) add(d.folder_id, { type: 'document', id: d.id, name: d.title, sort: d.sort });
    for (const c of tree.characters) add(c.folder_id, { type: 'character', id: c.id, name: c.name, sort: c.sort });
    for (const s of tree.scenes) add(s.folder_id, { type: 'scene', id: s.id, name: s.name, sort: s.sort, nodeType: s.node_type });
    for (const list of m.values()) list.sort((a, b) => (b.type === 'folder') - (a.type === 'folder') || a.sort - b.sort);
    return m;
  }, [tree]);

  const activeId = loc.pathname.split('/')[4];

  const create = async (type, folderId) => {
    try {
      const r = await api.post(`/projects/${pid}/${API[type]}`, { [type === 'document' ? 'title' : 'name']: DEFAULT_NAME[type], folderId });
      await reloadTree();
      if (type === 'character') reloadCharacters();
      if (folderId) toggle(folderId, true);
      nav(`/p/${pid}/${PATH[type]}/${r.item.id}`);
    } catch (e) { toast.error(e); }
  };
  const createFolder = async (parentId) => {
    const name = prompt('フォルダ名を入力してください', '新しいフォルダ');
    if (!name?.trim()) return;
    try {
      await api.post(`/projects/${pid}/folders`, { name, parentId });
      if (parentId) toggle(parentId, true);
      reloadTree();
    } catch (e) { toast.error(e); }
  };
  const removeFolder = async (f) => {
    const ok = await confirm({ title: 'フォルダの削除', message: `フォルダ「${f.name}」を削除します。中の資料・サブフォルダは削除されず、一つ上の階層へ移動します。`, okLabel: '削除', danger: true });
    if (!ok) return;
    try { await api.del(`/projects/${pid}/folders/${f.id}`); reloadTree(); } catch (e) { toast.error(e); }
  };
  const removeItem = async (it) => {
    const ok = await confirm({ title: '削除の確認', message: `「${it.name}」を削除しますか？削除した項目は「編集履歴」の「削除した項目」から復元できます。${it.type === 'scene' ? '\nこのシーンへの遷移（選択肢など）は解除されます。' : ''}`, okLabel: '削除', danger: true });
    if (!ok) return;
    try {
      await api.del(`/projects/${pid}/${API[it.type]}/${it.id}`);
      reloadTree();
      if (it.type === 'character') reloadCharacters();
      if (activeId === it.id) nav(`/p/${pid}`);
    } catch (e) { toast.error(e); }
  };
  const doRename = async () => {
    try {
      await api.patch(`/projects/${pid}/folders/${rename.id}`, { name: rename.name });
      setRename(null);
      reloadTree();
    } catch (e) { toast.error(e); }
  };

  /** 並び替え・移動: item を folderId の中の index 番目に入れる */
  const moveTo = async (item, folderId, index) => {
    const siblings = (children.get(folderId || 'root') || []).filter((x) => !(x.id === item.id && x.type === item.type));
    const sameGroup = siblings.filter((x) => (x.type === 'folder') === (item.type === 'folder'));
    const i = Math.max(0, Math.min(index ?? sameGroup.length, sameGroup.length));
    sameGroup.splice(i, 0, item);
    const items = sameGroup.map((x, n) => ({ type: x.type, id: x.id, folderId: folderId || null, sort: n }));
    try {
      await api.post(`/projects/${pid}/move`, { items });
      if (folderId) toggle(folderId, true);
      reloadTree();
    } catch (e) { toast.error(e); }
  };

  const onDrop = (e, target) => {
    e.preventDefault();
    e.stopPropagation();
    setDropAt(null);
    if (!drag || !canEdit) return;
    if (target.type === 'folder' && target.mode === 'into') return moveTo(drag, target.id, undefined);
    // 項目の前に挿入
    const list = (children.get(target.parent || 'root') || []).filter((x) => (x.type === 'folder') === (drag.type === 'folder') && !(x.id === drag.id));
    const idx = list.findIndex((x) => x.id === target.id);
    moveTo(drag, target.parent, idx < 0 ? undefined : idx);
  };

  const step = (item, parent, dir) => {
    const list = (children.get(parent || 'root') || []).filter((x) => (x.type === 'folder') === (item.type === 'folder'));
    const idx = list.findIndex((x) => x.id === item.id);
    moveTo(item, parent, Math.max(0, idx + dir));
  };

  const matches = (x) => !filter || x.name.toLowerCase().includes(filter.toLowerCase());
  const hasMatch = (fid) => (children.get(fid) || []).some((x) => (x.type === 'folder' ? matches(x) || hasMatch(x.id) : matches(x)));

  const renderList = (parent, depth) =>
    (children.get(parent || 'root') || []).map((x) => {
      if (x.type === 'folder') {
        if (filter && !matches(x) && !hasMatch(x.id)) return null;
        const isOpen = filter ? true : open[x.id] ?? depth === 0;
        return (
          <div key={x.id} className="tree-folder">
            <div
              className={`tree-row tree-folder-row ${dropAt === `${x.id}:into` ? 'drop-into' : ''} ${dropAt === `${x.id}:before` ? 'drop-before' : ''}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              draggable={canEdit}
              onDragStart={(e) => { e.stopPropagation(); setDrag({ ...x, parent }); e.dataTransfer.effectAllowed = 'move'; }}
              onDragEnd={() => { setDrag(null); setDropAt(null); }}
              onDragOver={(e) => { if (!drag) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); const mode = drag.type === 'folder' && e.clientY < r.top + r.height * 0.3 ? 'before' : 'into'; setDropAt(`${x.id}:${mode}`); }}
              onDrop={(e) => onDrop(e, dropAt === `${x.id}:before` ? { type: 'item', id: x.id, parent } : { type: 'folder', id: x.id, mode: 'into' })}
              onClick={() => toggle(x.id, !isOpen)}
            >
              <span className="tree-caret">{isOpen ? '▾' : '▸'}</span>
              <span className="tree-icon">📁</span>
              <span className="tree-name">{x.name}</span>
              {canEdit && <RowMenu items={[
                ['＋ 資料', () => create('document', x.id)],
                ['＋ キャラクター', () => create('character', x.id)],
                ['＋ シーン', () => create('scene', x.id)],
                ['＋ サブフォルダ', () => createFolder(x.id)],
                ['名前を変更', () => setRename({ id: x.id, name: x.name })],
                ['上へ', () => step(x, parent, -1)],
                ['下へ', () => step(x, parent, 1)],
                ['別のフォルダへ移動…', () => setMoveItem({ ...x, parent })],
                ['削除…', () => removeFolder(x), 'danger'],
              ]} />}
            </div>
            {isOpen && (
              <div className="tree-children">
                {renderList(x.id, depth + 1)}
                {(children.get(x.id) || []).length === 0 && <div className="tree-empty" style={{ paddingLeft: 26 + depth * 14 }}>（空のフォルダ）</div>}
              </div>
            )}
          </div>
        );
      }
      if (!matches(x)) return null;
      return (
        <div
          key={x.id}
          className={`tree-row tree-item ${activeId === x.id ? 'active' : ''} ${dropAt === `${x.id}:before` ? 'drop-before' : ''}`}
          style={{ paddingLeft: 22 + depth * 14 }}
          draggable={canEdit}
          onDragStart={(e) => { e.stopPropagation(); setDrag({ ...x, parent }); e.dataTransfer.effectAllowed = 'move'; }}
          onDragEnd={() => { setDrag(null); setDropAt(null); }}
          onDragOver={(e) => { if (!drag || drag.type === 'folder') return; e.preventDefault(); e.stopPropagation(); setDropAt(`${x.id}:before`); }}
          onDrop={(e) => onDrop(e, { type: 'item', id: x.id, parent })}
          onClick={() => nav(`/p/${pid}/${PATH[x.type]}/${x.id}`)}
        >
          <span className="tree-icon">{x.type === 'scene' ? NODE_ICON[x.nodeType] : ICON[x.type]}</span>
          <span className="tree-name">{x.name}</span>
          {canEdit && <RowMenu items={[
            ['上へ', () => step(x, parent, -1)],
            ['下へ', () => step(x, parent, 1)],
            ['別のフォルダへ移動…', () => setMoveItem({ ...x, parent })],
            ['削除…', () => removeItem(x), 'danger'],
          ]} />}
        </div>
      );
    });

  return (
    <div className="tree">
      <div className="tree-head">
        <input className="tree-filter" placeholder="🔍 絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {canEdit && <button className="icon-btn" title="フォルダを追加" onClick={() => createFolder(null)}>＋📁</button>}
      </div>
      <div
        className={`tree-body ${dropAt === 'root' ? 'drop-into' : ''}`}
        onDragOver={(e) => { if (drag) { e.preventDefault(); setDropAt('root'); } }}
        onDrop={(e) => { e.preventDefault(); setDropAt(null); if (drag) moveTo(drag, null); }}
      >
        {renderList(null, 0)}
      </div>
      {canEdit && <p className="tree-tip">ドラッグで並び替え・フォルダへ移動できます（スマホは各行の ⋯ から）</p>}
      {rename && (
        <Modal title="フォルダ名を変更" onClose={() => setRename(null)} footer={<><button className="btn" onClick={() => setRename(null)}>キャンセル</button><button className="btn btn-primary" onClick={doRename}>変更</button></>}>
          <input value={rename.name} onChange={(e) => setRename({ ...rename, name: e.target.value })} autoFocus onKeyDown={(e) => e.key === 'Enter' && doRename()} />
        </Modal>
      )}
      {moveItem && (
        <Modal title={`「${moveItem.name}」の移動先`} onClose={() => setMoveItem(null)}>
          <div className="move-list">
            <button className="move-target" onClick={() => { moveTo(moveItem, null); setMoveItem(null); }}>（最上位）</button>
            {tree.folders.filter((f) => f.id !== moveItem.id).map((f) => (
              <button key={f.id} className="move-target" onClick={() => { moveTo(moveItem, f.id); setMoveItem(null); }}>📁 {folderPath(tree.folders, f)}</button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function folderPath(folders, f) {
  const names = [];
  for (let c = f, n = 0; c && n < 20; c = folders.find((x) => x.id === c.parent_id), n++) names.unshift(c.name);
  return names.join(' / ');
}

function RowMenu({ items }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="row-menu" onClick={(e) => e.stopPropagation()}>
      <button className="icon-btn icon-btn-sm" onClick={() => setOpen(!open)} aria-label="操作メニュー">⋯</button>
      {open && (
        <div className="menu menu-right" onMouseLeave={() => setOpen(false)}>
          {items.map(([label, fn, cls]) => (
            <button key={label} className={cls} onClick={() => { setOpen(false); fn(); }}>{label}</button>
          ))}
        </div>
      )}
    </span>
  );
}
