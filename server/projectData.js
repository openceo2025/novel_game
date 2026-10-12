import crypto from 'node:crypto';
import { all, get, run, newId, now, parseJSON } from './db.js';
import { emptySceneData } from '../shared/graph.js';

export const DEFAULT_FOLDERS = [
  ['world', '世界観・設定'],
  ['main', 'メインストーリー'],
  ['route', '個別ルート'],
  ['character', 'キャラクター設定'],
  ['quotes', 'お気に入りのセリフ'],
  ['assets', '素材'],
];

export function defaultSettings() {
  return {
    variables: [{ name: 'affection', label: '好感度', type: 'number', initial: 0 }],
    titleBgAssetId: null,
    titleBgmAssetId: null,
    textSpeed: 40,
    autoWait: 1500,
    messageStyle: 'dark',
  };
}

/** 新規作品の初期データ（フォルダ・開始ノード・最初のシーン）を作成 */
export function seedProject(projectId, userId) {
  const t = now();
  const folderIds = {};
  DEFAULT_FOLDERS.forEach(([kind, name], i) => {
    const id = newId();
    folderIds[kind] = id;
    run('INSERT INTO folders (id, project_id, parent_id, name, kind, sort, created_at) VALUES (?,?,?,?,?,?,?)', id, projectId, null, name, kind, i, t);
  });
  const firstId = newId();
  const startData = { ...emptySceneData(), next: firstId };
  const firstData = {
    ...emptySceneData(),
    steps: [{ id: newId(), type: 'text', speaker: '', text: 'ここに最初の文章を書きましょう。' }],
  };
  run(
    'INSERT INTO scenes (id, project_id, folder_id, name, node_type, data, pos_x, pos_y, sort, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    newId(), projectId, folderIds.main, '開始', 'start', JSON.stringify(startData), 0, 0, 0, t, t, userId,
  );
  run(
    'INSERT INTO scenes (id, project_id, folder_id, name, node_type, data, pos_x, pos_y, sort, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    firstId, projectId, folderIds.main, 'プロローグ', 'scene', JSON.stringify(firstData), 280, 0, 1, t, t, userId,
  );
  return folderIds;
}

export function touchProject(projectId) {
  run('UPDATE projects SET updated_at = ? WHERE id = ?', now(), projectId);
}

/** 作品の全データを1つのオブジェクトにまとめる（複製・エクスポート用） */
export function dumpProject(projectId) {
  const project = get('SELECT * FROM projects WHERE id = ?', projectId);
  return {
    format: 'novel-game-studio',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      synopsis: project.synopsis,
      genre: project.genre,
      thumbnail_asset_id: project.thumbnail_asset_id,
      settings: parseJSON(project.settings, {}),
    },
    folders: all('SELECT id, parent_id, name, kind, sort FROM folders WHERE project_id = ?', projectId),
    documents: all('SELECT id, folder_id, title, body, attachments, sort FROM documents WHERE project_id = ?', projectId),
    characters: all('SELECT id, folder_id, name, data, sort FROM characters WHERE project_id = ?', projectId),
    scenes: all('SELECT id, folder_id, name, node_type, data, pos_x, pos_y, sort FROM scenes WHERE project_id = ?', projectId),
    assets: all('SELECT id, character_id, kind, name, purpose, expression, memo, meta, mime, size, storage_key, original_name, sort FROM assets WHERE project_id = ?', projectId),
  };
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * ダンプから新しい作品を作成する。全UUIDを新規IDに置換するので、
 * シーン間参照・素材参照・キャラクター参照が新作品内で一貫して付け替えられる。
 * @param resolveFile (asset) => storage_key  素材ファイルの保存先を返す
 */
export function restoreDump(dump, { userId, title, resolveFile }) {
  if (dump?.format !== 'novel-game-studio') throw new Error('対応していないデータ形式です');
  const map = new Map();
  const remap = (s) =>
    typeof s === 'string'
      ? s.replace(UUID_RE, (m) => {
          const k = m.toLowerCase();
          if (!map.has(k)) map.set(k, crypto.randomUUID());
          return map.get(k);
        })
      : s;
  const storageKeys = new Map(dump.assets.map((a) => [a.id, resolveFile(a)]));
  const d = JSON.parse(remap(JSON.stringify({ ...dump, assets: dump.assets.map((a) => ({ ...a, storage_key: '' })) })));
  const t = now();
  const pid = d.project.id;
  run(
    'INSERT INTO projects (id, title, synopsis, genre, thumbnail_asset_id, settings, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    pid, title ?? d.project.title, d.project.synopsis || '', d.project.genre || '', d.project.thumbnail_asset_id || null,
    JSON.stringify(d.project.settings || defaultSettings()), userId, t, t,
  );
  run('INSERT INTO members (project_id, user_id, role, created_at) VALUES (?,?,?,?)', pid, userId, 'admin', t);
  // 親フォルダが先に存在する必要はない（FKは SET NULL のみ）が、念のため親なし→ありの順で挿入
  const folders = [...d.folders].sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0));
  const folderIds = new Set(folders.map((f) => f.id));
  for (const f of folders) {
    run('INSERT INTO folders (id, project_id, parent_id, name, kind, sort, created_at) VALUES (?,?,?,?,?,?,?)', f.id, pid, null, f.name, f.kind || 'custom', f.sort || 0, t);
  }
  for (const f of folders) if (f.parent_id && folderIds.has(f.parent_id)) run('UPDATE folders SET parent_id = ? WHERE id = ?', f.parent_id, f.id);
  const fid = (id) => (id && folderIds.has(id) ? id : null);
  for (const x of d.documents) {
    run('INSERT INTO documents (id, project_id, folder_id, title, body, attachments, sort, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
      x.id, pid, fid(x.folder_id), x.title, x.body || '', x.attachments || '[]', x.sort || 0, t, t, userId);
  }
  for (const x of d.characters) {
    run('INSERT INTO characters (id, project_id, folder_id, name, data, sort, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?)',
      x.id, pid, fid(x.folder_id), x.name, x.data || '{}', x.sort || 0, t, t, userId);
  }
  for (const x of d.scenes) {
    run('INSERT INTO scenes (id, project_id, folder_id, name, node_type, data, pos_x, pos_y, sort, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      x.id, pid, fid(x.folder_id), x.name, x.node_type || 'scene', x.data || '{}', x.pos_x || 0, x.pos_y || 0, x.sort || 0, t, t, userId);
  }
  const charIds = new Set(d.characters.map((c) => c.id));
  d.assets.forEach((x, i) => {
    const key = storageKeys.get(dump.assets[i].id);
    if (!key) return;
    run('INSERT INTO assets (id, project_id, character_id, kind, name, purpose, expression, memo, meta, mime, size, storage_key, original_name, sort, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      x.id, pid, charIds.has(x.character_id) ? x.character_id : null, x.kind, x.name, x.purpose || '', x.expression || '', x.memo || '', x.meta || '{}',
      x.mime, x.size || 0, key, x.original_name || '', x.sort || 0, userId, t, t);
  });
  return pid;
}
