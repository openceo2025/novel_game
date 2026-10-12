import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import { config } from '../config.js';
import { get, all, run, newId, now, tx, parseJSON } from '../db.js';
import { requireUser } from '../auth.js';
import { requireRole, getOwned, ROLE_LABELS } from '../permissions.js';
import { h, bad, str, requireStr, num, notFound } from '../util.js';
import { logActivity } from '../history.js';
import { seedProject, defaultSettings, dumpProject, restoreDump, touchProject } from '../projectData.js';
import { filePath, saveFile, sniff, sweepOrphanFiles } from '../storage.js';

const r = Router();
const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxImportMB * 1024 * 1024, files: 1 } });

export function projectSummary(p, role) {
  const members = all(
    `SELECT u.id, u.name, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.created_at`,
    p.id,
  );
  return {
    id: p.id,
    title: p.title,
    synopsis: p.synopsis,
    genre: p.genre,
    thumbnailAssetId: p.thumbnail_asset_id,
    settings: { ...defaultSettings(), ...parseJSON(p.settings, {}) },
    visibility: p.visibility,
    publishSlug: p.visibility === 'public' ? p.publish_slug : null,
    publishedAt: p.published_at,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    version: p.version,
    role,
    roleLabel: ROLE_LABELS[role],
    members,
  };
}

r.get('/projects', requireUser, (req, res) => {
  const rows = all(
    `SELECT p.*, m.role FROM projects p JOIN members m ON m.project_id = p.id WHERE m.user_id = ? ORDER BY p.updated_at DESC`,
    req.user.id,
  );
  res.json({ projects: rows.map((p) => projectSummary(p, p.role)) });
});

r.post('/projects', requireUser, h((req, res) => {
  const title = requireStr(req.body.title, '作品タイトル', 100);
  const id = newId();
  const t = now();
  tx(() => {
    run(
      'INSERT INTO projects (id, title, synopsis, genre, settings, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
      id, title, str(req.body.synopsis, 5000), str(req.body.genre, 50), JSON.stringify(defaultSettings()), req.user.id, t, t,
    );
    run('INSERT INTO members (project_id, user_id, role, created_at) VALUES (?,?,?,?)', id, req.user.id, 'admin', t);
    seedProject(id, req.user.id);
    logActivity(id, req.user.id, '作品を作成', 'project', id, title);
  });
  res.json({ project: projectSummary(get('SELECT * FROM projects WHERE id = ?', id), 'admin') });
}));

r.get('/projects/:pid', requireRole('viewer'), (req, res) => {
  res.json({ project: projectSummary(req.project, req.role) });
});

r.patch('/projects/:pid', requireRole('admin'), h((req, res) => {
  const p = req.project;
  if (req.body.version !== undefined && Number(req.body.version) !== p.version) {
    return res.status(409).json({ error: '他のメンバーが作品設定を更新しました。再読み込みしてください', current: projectSummary(p, req.role) });
  }
  const title = req.body.title !== undefined ? requireStr(req.body.title, '作品タイトル', 100) : p.title;
  const synopsis = req.body.synopsis !== undefined ? str(req.body.synopsis, 5000) : p.synopsis;
  const genre = req.body.genre !== undefined ? str(req.body.genre, 50) : p.genre;
  let thumb = p.thumbnail_asset_id;
  if (req.body.thumbnailAssetId !== undefined) {
    thumb = req.body.thumbnailAssetId || null;
    if (thumb) getOwned('assets', thumb, p.id);
  }
  let settings = parseJSON(p.settings, {});
  if (req.body.settings && typeof req.body.settings === 'object') {
    const s = req.body.settings;
    const vars = Array.isArray(s.variables) ? s.variables : settings.variables || [];
    settings = {
      ...settings,
      variables: vars
        .filter((v) => v && /^[A-Za-z_぀-ヿ一-鿿][\w぀-ヿ一-鿿]*$/.test(String(v.name || '')))
        .slice(0, 100)
        .map((v) => ({ name: str(v.name, 40), label: str(v.label, 40), type: v.type === 'flag' ? 'flag' : 'number', initial: v.type === 'flag' ? Boolean(v.initial === true || v.initial === 'true') : num(v.initial) })),
      titleBgAssetId: s.titleBgAssetId !== undefined ? s.titleBgAssetId || null : settings.titleBgAssetId,
      titleBgmAssetId: s.titleBgmAssetId !== undefined ? s.titleBgmAssetId || null : settings.titleBgmAssetId,
      textSpeed: s.textSpeed !== undefined ? Math.max(0, Math.min(200, num(s.textSpeed, 40))) : settings.textSpeed,
      autoWait: s.autoWait !== undefined ? Math.max(200, Math.min(10000, num(s.autoWait, 1500))) : settings.autoWait,
      messageStyle: s.messageStyle !== undefined ? str(s.messageStyle, 20) : settings.messageStyle,
    };
    for (const k of ['titleBgAssetId', 'titleBgmAssetId']) if (settings[k]) getOwned('assets', settings[k], p.id);
  }
  run(
    'UPDATE projects SET title = ?, synopsis = ?, genre = ?, thumbnail_asset_id = ?, settings = ?, updated_at = ?, version = version + 1 WHERE id = ?',
    title, synopsis, genre, thumb, JSON.stringify(settings), now(), p.id,
  );
  logActivity(p.id, req.user.id, '作品設定を変更', 'project', p.id, title);
  res.json({ project: projectSummary(get('SELECT * FROM projects WHERE id = ?', p.id), req.role) });
}));

r.delete('/projects/:pid', requireRole('admin'), h((req, res) => {
  if (str(req.body?.confirmTitle, 100) !== req.project.title) throw bad('確認のため作品タイトルを正確に入力してください');
  tx(() => run('DELETE FROM projects WHERE id = ?', req.project.id));
  sweepOrphanFiles();
  res.json({ ok: true });
}));

r.post('/projects/:pid/duplicate', requireRole('editor'), h((req, res) => {
  const dump = dumpProject(req.project.id);
  const pid = tx(() => {
    const id = restoreDump(dump, { userId: req.user.id, title: `${req.project.title} のコピー`, resolveFile: (a) => a.storage_key });
    logActivity(id, req.user.id, '作品を複製して作成', 'project', id, `複製元: ${req.project.title}`);
    return id;
  });
  res.json({ project: projectSummary(get('SELECT * FROM projects WHERE id = ?', pid), 'admin') });
}));

// ---- エクスポート / インポート（作品単位のバックアップと復元） ----
r.get('/projects/:pid/export', requireRole('admin'), h((req, res) => {
  const dump = dumpProject(req.project.id);
  const zip = new AdmZip();
  zip.addFile('project.json', Buffer.from(JSON.stringify(dump, null, 2)));
  for (const a of dump.assets) {
    try {
      zip.addFile(`files/${a.id}`, fs.readFileSync(filePath(a.storage_key)));
    } catch {}
  }
  logActivity(req.project.id, req.user.id, '作品をエクスポート', 'project', req.project.id, req.project.title);
  const name = encodeURIComponent(`${req.project.title}_${new Date().toISOString().slice(0, 10)}.zip`);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${name}`);
  res.send(zip.toBuffer());
}));

r.post('/projects/import', requireUser, importUpload.single('file'), h((req, res) => {
  if (!req.file) throw bad('ファイルを選択してください');
  let zip, dump;
  try {
    zip = new AdmZip(req.file.buffer);
    dump = JSON.parse(zip.readAsText('project.json'));
  } catch {
    throw bad('バックアップファイル（.zip）を読み込めませんでした');
  }
  if (dump?.format !== 'novel-game-studio') throw bad('このアプリのバックアップファイルではありません');
  const pid = tx(() => {
    const tmpPid = newId();
    const id = restoreDump(dump, {
      userId: req.user.id,
      title: `${dump.project.title}（復元）`,
      resolveFile: (a) => {
        const entry = zip.getEntry(`files/${a.id}`);
        if (!entry) return null;
        const buf = entry.getData();
        const info = sniff(buf);
        if (!info) return null;
        return saveFile(tmpPid, buf, info.ext);
      },
    });
    logActivity(id, req.user.id, 'バックアップから作品を復元', 'project', id, dump.project.title);
    return id;
  });
  res.json({ project: projectSummary(get('SELECT * FROM projects WHERE id = ?', pid), 'admin') });
}));

// ---- ツリー（フォルダ＋各項目の概要） ----
r.get('/projects/:pid/tree', requireRole('viewer'), (req, res) => {
  const pid = req.project.id;
  res.json({
    folders: all('SELECT id, parent_id, name, kind, sort FROM folders WHERE project_id = ? ORDER BY sort, created_at', pid),
    documents: all('SELECT id, folder_id, title, sort, updated_at, version FROM documents WHERE project_id = ? ORDER BY sort, created_at', pid),
    characters: all('SELECT id, folder_id, name, sort, updated_at, version FROM characters WHERE project_id = ? ORDER BY sort, created_at', pid),
    scenes: all('SELECT id, folder_id, name, node_type, sort, updated_at, version FROM scenes WHERE project_id = ? ORDER BY sort, created_at', pid),
  });
});

// ---- フォルダ ----
r.post('/projects/:pid/folders', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const name = requireStr(req.body.name, 'フォルダ名', 100);
  const parent = req.body.parentId ? getOwned('folders', req.body.parentId, pid).id : null;
  const id = newId();
  const sort = (get('SELECT MAX(sort) m FROM folders WHERE project_id = ? AND parent_id IS ?', pid, parent)?.m ?? -1) + 1;
  run('INSERT INTO folders (id, project_id, parent_id, name, kind, sort, created_at) VALUES (?,?,?,?,?,?,?)', id, pid, parent, name, 'custom', sort, now());
  logActivity(pid, req.user.id, 'フォルダを作成', 'folder', id, name);
  touchProject(pid);
  res.json({ folder: get('SELECT id, parent_id, name, kind, sort FROM folders WHERE id = ?', id) });
}));

r.patch('/projects/:pid/folders/:fid', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const f = getOwned('folders', req.params.fid, pid);
  const name = req.body.name !== undefined ? requireStr(req.body.name, 'フォルダ名', 100) : f.name;
  run('UPDATE folders SET name = ? WHERE id = ?', name, f.id);
  if (name !== f.name) logActivity(pid, req.user.id, 'フォルダ名を変更', 'folder', f.id, `${f.name} → ${name}`);
  touchProject(pid);
  res.json({ ok: true });
}));

r.delete('/projects/:pid/folders/:fid', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const f = getOwned('folders', req.params.fid, pid);
  // 中身は削除せず、親フォルダへ移動する（誤操作でデータが消えないように）
  tx(() => {
    for (const t of ['documents', 'characters', 'scenes']) run(`UPDATE ${t} SET folder_id = ? WHERE folder_id = ? AND project_id = ?`, f.parent_id, f.id, pid);
    run('UPDATE folders SET parent_id = ? WHERE parent_id = ? AND project_id = ?', f.parent_id, f.id, pid);
    run('DELETE FROM folders WHERE id = ?', f.id);
  });
  logActivity(pid, req.user.id, 'フォルダを削除（中身は親フォルダへ移動）', 'folder', f.id, f.name);
  touchProject(pid);
  res.json({ ok: true });
}));

/** 並び替え・別フォルダへの移動。items: [{type, id, folderId, sort}] */
r.post('/projects/:pid/move', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 500) : [];
  const tables = { folder: 'folders', document: 'documents', character: 'characters', scene: 'scenes' };
  tx(() => {
    for (const it of items) {
      const table = tables[it.type];
      if (!table) throw bad('invalid type');
      const row = getOwned(table, it.id, pid);
      const target = it.folderId ? getOwned('folders', it.folderId, pid).id : null;
      if (it.type === 'folder') {
        // 自分自身や子孫フォルダの下には移動できない
        for (let cur = target; cur; cur = get('SELECT parent_id FROM folders WHERE id = ?', cur)?.parent_id) {
          if (cur === row.id) throw bad('フォルダを自分自身の中に移動することはできません');
        }
        run('UPDATE folders SET parent_id = ?, sort = ? WHERE id = ?', target, num(it.sort), row.id);
      } else {
        run(`UPDATE ${table} SET folder_id = ?, sort = ? WHERE id = ?`, target, num(it.sort), row.id);
      }
    }
  });
  if (items.length) touchProject(pid);
  res.json({ ok: true });
}));

export default r;
