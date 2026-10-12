import { Router } from 'express';
import { get, all, run, newId, now, tx, parseJSON } from '../db.js';
import { requireRole, getOwned } from '../permissions.js';
import { h, bad, str, requireStr, num } from '../util.js';
import { logActivity, saveRevision } from '../history.js';
import { touchProject } from '../projectData.js';
import { normalizeSceneData, NODE_TYPES, emptySceneData } from '../../shared/graph.js';

const r = Router();

const MAX_JSON = 2_000_000;

function userName(id) {
  return id ? get('SELECT name FROM users WHERE id = ?', id)?.name ?? '(削除されたユーザー)' : '';
}

// エンティティごとの定義
const defs = {
  documents: {
    label: '資料',
    nameField: 'title',
    out: (row) => ({
      id: row.id, folderId: row.folder_id, title: row.title, body: row.body, attachments: parseJSON(row.attachments, []),
      version: row.version, updatedAt: row.updated_at, updatedBy: row.updated_by, updatedByName: userName(row.updated_by),
    }),
    // 入力 → カラム値
    input: (b, prev, pid) => {
      const title = b.title !== undefined ? requireStr(b.title, 'タイトル', 200) : prev?.title ?? '無題の資料';
      const body = b.body !== undefined ? str(b.body, MAX_JSON) : prev?.body ?? '';
      let attachments = prev ? parseJSON(prev.attachments, []) : [];
      if (Array.isArray(b.attachments)) {
        attachments = b.attachments.slice(0, 100).map(String);
        for (const a of attachments) getOwned('assets', a, pid);
      }
      return { title, body, attachments: JSON.stringify(attachments) };
    },
    snapshot: (row) => ({ title: row.title, body: row.body, attachments: parseJSON(row.attachments, []) }),
  },
  characters: {
    label: 'キャラクター',
    nameField: 'name',
    out: (row) => ({
      id: row.id, folderId: row.folder_id, name: row.name, data: parseJSON(row.data, {}),
      version: row.version, updatedAt: row.updated_at, updatedBy: row.updated_by, updatedByName: userName(row.updated_by),
    }),
    input: (b, prev) => {
      const name = b.name !== undefined ? requireStr(b.name, 'キャラクター名', 100) : prev?.name ?? '新しいキャラクター';
      let data = prev ? parseJSON(prev.data, {}) : { color: '#e86a92' };
      if (b.data && typeof b.data === 'object') data = b.data;
      const json = JSON.stringify(data);
      if (json.length > MAX_JSON) throw bad('データが大きすぎます');
      return { name, data: json };
    },
    snapshot: (row) => ({ name: row.name, data: parseJSON(row.data, {}) }),
  },
  scenes: {
    label: 'シーン',
    nameField: 'name',
    out: (row) => ({
      id: row.id, folderId: row.folder_id, name: row.name, nodeType: row.node_type, data: normalizeSceneData(parseJSON(row.data, {})),
      x: row.pos_x, y: row.pos_y, version: row.version, updatedAt: row.updated_at, updatedBy: row.updated_by, updatedByName: userName(row.updated_by),
    }),
    input: (b, prev) => {
      const name = b.name !== undefined ? requireStr(b.name, 'シーン名', 200) : prev?.name ?? '新しいシーン';
      let nodeType = b.nodeType !== undefined ? String(b.nodeType) : prev?.node_type ?? 'scene';
      if (!NODE_TYPES[nodeType]) throw bad('ノードの種類が不正です');
      let data = prev ? parseJSON(prev.data, emptySceneData()) : emptySceneData();
      if (b.data && typeof b.data === 'object') data = normalizeSceneData(b.data);
      const json = JSON.stringify(data);
      if (json.length > MAX_JSON) throw bad('シーンのデータが大きすぎます。シーンを分割してください');
      return { name, node_type: nodeType, data: json };
    },
    snapshot: (row) => ({ name: row.name, nodeType: row.node_type, data: parseJSON(row.data, {}) }),
  },
};

for (const [table, def] of Object.entries(defs)) {
  const base = `/projects/:pid/${table}`;

  r.get(base, requireRole('viewer'), (req, res) => {
    const rows = all(`SELECT * FROM ${table} WHERE project_id = ? ORDER BY sort, created_at`, req.project.id);
    res.json({ items: rows.map(def.out) });
  });

  r.get(`${base}/:id`, requireRole('viewer'), (req, res) => {
    res.json({ item: def.out(getOwned(table, req.params.id, req.project.id)) });
  });

  // 軽量な版番号チェック（他メンバーの更新検知用ポーリング）
  r.get(`${base}/:id/version`, requireRole('viewer'), (req, res) => {
    const row = getOwned(table, req.params.id, req.project.id);
    res.json({ version: row.version, updatedAt: row.updated_at, updatedByName: userName(row.updated_by) });
  });

  r.post(base, requireRole('editor'), h((req, res) => {
    const pid = req.project.id;
    const folderId = req.body.folderId ? getOwned('folders', req.body.folderId, pid).id : null;
    const cols = def.input(req.body, null, pid);
    const id = newId();
    const t = now();
    const sort = (get(`SELECT MAX(sort) m FROM ${table} WHERE project_id = ? AND folder_id IS ?`, pid, folderId)?.m ?? -1) + 1;
    const names = Object.keys(cols);
    const extra = table === 'scenes' ? { pos_x: num(req.body.x), pos_y: num(req.body.y) } : {};
    const allCols = { id, project_id: pid, folder_id: folderId, ...cols, ...extra, sort, created_at: t, updated_at: t, updated_by: req.user.id };
    tx(() => {
      run(`INSERT INTO ${table} (${Object.keys(allCols).join(',')}) VALUES (${Object.keys(allCols).map(() => '?').join(',')})`, ...Object.values(allCols));
      const row = get(`SELECT * FROM ${table} WHERE id = ?`, id);
      saveRevision(pid, table, id, 1, def.snapshot(row), req.user.id);
      logActivity(pid, req.user.id, `${def.label}を作成`, table, id, row[def.nameField]);
      touchProject(pid);
    });
    void names;
    res.json({ item: def.out(get(`SELECT * FROM ${table} WHERE id = ?`, id)) });
  }));

  /**
   * 更新。クライアントが編集を始めた時点の version を送り、サーバー側と一致しない場合は
   * 409 を返して現在の内容を添える（他メンバーの変更を黙って上書きしない）。
   * force: true の場合のみ、競合を確認したうえでの上書きを許可する。
   */
  r.put(`${base}/:id`, requireRole('editor'), h((req, res) => {
    const pid = req.project.id;
    const prev = getOwned(table, req.params.id, pid);
    if (!req.body.force && Number(req.body.version) !== prev.version) {
      return res.status(409).json({
        error: `他のメンバー（${userName(prev.updated_by)}）がこの${def.label}を更新しました`,
        current: def.out(prev),
      });
    }
    const cols = def.input(req.body, prev, pid);
    const sets = Object.keys(cols).map((k) => `${k} = ?`).join(', ');
    const t = now();
    tx(() => {
      run(`UPDATE ${table} SET ${sets}, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?`, ...Object.values(cols), t, req.user.id, prev.id);
      const row = get(`SELECT * FROM ${table} WHERE id = ?`, prev.id);
      saveRevision(pid, table, prev.id, row.version, def.snapshot(row), req.user.id);
      // 自動保存ごとに履歴を残すと膨大になるので、アクティビティは5分に1回まで
      const recent = get(
        'SELECT 1 FROM activity WHERE project_id = ? AND user_id = ? AND target_id = ? AND created_at > ? LIMIT 1',
        pid, req.user.id, prev.id, t - 5 * 60_000,
      );
      if (!recent || req.body.force) logActivity(pid, req.user.id, req.body.force ? `${def.label}を上書き保存（競合解決）` : `${def.label}を編集`, table, prev.id, row[def.nameField]);
      touchProject(pid);
    });
    res.json({ item: def.out(get(`SELECT * FROM ${table} WHERE id = ?`, prev.id)) });
  }));

  r.delete(`${base}/:id`, requireRole('editor'), h((req, res) => {
    const pid = req.project.id;
    const row = getOwned(table, req.params.id, pid);
    if (table === 'scenes' && row.node_type === 'start' && get("SELECT COUNT(*) c FROM scenes WHERE project_id = ? AND node_type = 'start'", pid).c <= 1) {
      throw bad('開始ノードは削除できません');
    }
    tx(() => {
      // 削除前の内容を履歴に残しておく（復元可能）
      run(
        'INSERT INTO revisions (id, project_id, entity_type, entity_id, version, snapshot, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
        newId(), pid, table, row.id, row.version, JSON.stringify({ ...def.snapshot(row), deleted: true, folderId: row.folder_id }), req.user.id, now(),
      );
      if (table === 'scenes') unlinkScene(pid, row.id, req.user.id);
      if (table === 'characters') run('UPDATE assets SET character_id = NULL WHERE character_id = ? AND project_id = ?', row.id, pid);
      run(`DELETE FROM ${table} WHERE id = ?`, row.id);
      logActivity(pid, req.user.id, `${def.label}を削除`, table, row.id, row[def.nameField]);
      touchProject(pid);
    });
    res.json({ ok: true });
  }));
}

/** 削除されるシーンへの参照を他シーンから外す（壊れた遷移が残らないように） */
function unlinkScene(pid, sceneId, userId) {
  for (const s of all('SELECT * FROM scenes WHERE project_id = ? AND id != ?', pid, sceneId)) {
    const d = normalizeSceneData(parseJSON(s.data, {}));
    let changed = false;
    if (d.next === sceneId) { d.next = null; changed = true; }
    for (const c of d.choices) if (c.target === sceneId) { c.target = null; changed = true; }
    for (const b of d.branches) if (b.target === sceneId) { b.target = null; changed = true; }
    if (changed) run('UPDATE scenes SET data = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?', JSON.stringify(d), now(), userId, s.id);
  }
}

// 分岐図上のノード位置（本文の競合とは無関係なので版番号を上げない）
r.patch('/projects/:pid/scenes/:id/position', requireRole('editor'), h((req, res) => {
  const row = getOwned('scenes', req.params.id, req.project.id);
  run('UPDATE scenes SET pos_x = ?, pos_y = ? WHERE id = ?', num(req.body.x), num(req.body.y), row.id);
  res.json({ ok: true });
}));

// ---- 版の確認・復元 ----
r.get('/projects/:pid/revisions', requireRole('viewer'), h((req, res) => {
  const type = str(req.query.type, 20);
  if (!defs[type]) throw bad('invalid type');
  const rows = all(
    `SELECT r.id, r.version, r.snapshot, r.created_at, r.user_id, u.name user_name FROM revisions r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.project_id = ? AND r.entity_type = ? AND r.entity_id = ? ORDER BY r.created_at DESC LIMIT 100`,
    req.project.id, type, str(req.query.id, 64),
  );
  res.json({ revisions: rows.map((x) => ({ id: x.id, version: x.version, snapshot: parseJSON(x.snapshot, {}), createdAt: x.created_at, userName: x.user_name || '(不明)' })) });
}));

// 削除済み項目の一覧（ゴミ箱）
r.get('/projects/:pid/trash', requireRole('viewer'), (req, res) => {
  const rows = all(
    `SELECT r.id, r.entity_type, r.entity_id, r.snapshot, r.created_at, u.name user_name FROM revisions r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.project_id = ? AND r.snapshot LIKE '%"deleted":true%' ORDER BY r.created_at DESC LIMIT 200`,
    req.project.id,
  );
  const items = rows
    .filter((x) => !get(`SELECT 1 FROM ${defs[x.entity_type] ? x.entity_type : 'documents'} WHERE id = ?`, x.entity_id))
    .map((x) => {
      const s = parseJSON(x.snapshot, {});
      return { revisionId: x.id, type: x.entity_type, id: x.entity_id, name: s.title || s.name, deletedAt: x.created_at, userName: x.user_name };
    });
  res.json({ items });
});

r.post('/projects/:pid/revisions/:rid/restore', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const rev = getOwned('revisions', req.params.rid, pid);
  const def = defs[rev.entity_type];
  if (!def) throw bad('復元できない種類です');
  const snap = parseJSON(rev.snapshot, {});
  const existing = get(`SELECT * FROM ${rev.entity_type} WHERE id = ? AND project_id = ?`, rev.entity_id, pid);
  const body = rev.entity_type === 'documents' ? { title: snap.title, body: snap.body, attachments: (snap.attachments || []).filter((a) => get('SELECT 1 FROM assets WHERE id = ? AND project_id = ?', a, pid)) }
    : rev.entity_type === 'characters' ? { name: snap.name, data: snap.data }
    : { name: snap.name, nodeType: snap.nodeType, data: snap.data };
  const t = now();
  tx(() => {
    if (existing) {
      const cols = def.input(body, existing, pid);
      const sets = Object.keys(cols).map((k) => `${k} = ?`).join(', ');
      run(`UPDATE ${rev.entity_type} SET ${sets}, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?`, ...Object.values(cols), t, req.user.id, existing.id);
    } else {
      const cols = def.input(body, null, pid);
      const folder = snap.folderId && get('SELECT id FROM folders WHERE id = ? AND project_id = ?', snap.folderId, pid) ? snap.folderId : null;
      const allCols = { id: rev.entity_id, project_id: pid, folder_id: folder, ...cols, sort: 9999, created_at: t, updated_at: t, updated_by: req.user.id };
      run(`INSERT INTO ${rev.entity_type} (${Object.keys(allCols).join(',')}) VALUES (${Object.keys(allCols).map(() => '?').join(',')})`, ...Object.values(allCols));
    }
    const row = get(`SELECT * FROM ${rev.entity_type} WHERE id = ?`, rev.entity_id);
    run(
      'INSERT INTO revisions (id, project_id, entity_type, entity_id, version, snapshot, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
      newId(), pid, rev.entity_type, row.id, row.version, JSON.stringify(def.snapshot(row)), req.user.id, t,
    );
    logActivity(pid, req.user.id, `${def.label}を過去の版から復元`, rev.entity_type, row.id, row[def.nameField], new Date(rev.created_at).toLocaleString('ja-JP'));
    touchProject(pid);
  });
  res.json({ item: def.out(get(`SELECT * FROM ${rev.entity_type} WHERE id = ?`, rev.entity_id)) });
}));

// ---- 編集履歴（アクティビティ） ----
r.get('/projects/:pid/activity', requireRole('viewer'), (req, res) => {
  const before = num(req.query.before, Date.now() + 1);
  const rows = all(
    `SELECT a.*, u.name user_name FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.project_id = ? AND a.created_at < ? ORDER BY a.created_at DESC LIMIT 100`,
    req.project.id, before,
  );
  res.json({
    items: rows.map((a) => ({ id: a.id, action: a.action, targetType: a.target_type, targetId: a.target_id, targetLabel: a.target_label, detail: a.detail, createdAt: a.created_at, userName: a.user_name || '(削除されたユーザー)' })),
  });
});

// ---- 最近の変更（他メンバーの更新通知用） ----
r.get('/projects/:pid/changes', requireRole('viewer'), (req, res) => {
  const since = num(req.query.since, Date.now());
  const pid = req.project.id;
  const rows = all(
    `SELECT a.action, a.target_label, a.created_at, u.name user_name FROM activity a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.project_id = ? AND a.created_at > ? AND (a.user_id IS NULL OR a.user_id != ?) ORDER BY a.created_at DESC LIMIT 20`,
    pid, since, req.user.id,
  );
  res.json({ now: Date.now(), updatedAt: req.project.updated_at, changes: rows.map((a) => ({ action: a.action, label: a.target_label, at: a.created_at, userName: a.user_name })) });
});

export default r;
