import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { get, all, run, newId, now, tx, parseJSON } from '../db.js';
import { requireRole, getOwned } from '../permissions.js';
import { h, bad, str, num } from '../util.js';
import { logActivity } from '../history.js';
import { touchProject } from '../projectData.js';
import { ASSET_KINDS, validateUpload, saveFile, filePath, deleteFileIfUnused } from '../storage.js';

const r = Router();
export const KIND_LABELS = {
  sprite: 'キャラクター立ち絵',
  expression: '表情差分',
  background: '背景画像',
  image: 'その他の画像',
  bgm: 'BGM',
  se: '効果音',
  audio: 'その他の音声',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.max(config.maxImageMB, config.maxAudioMB) * 1024 * 1024, files: 1 },
});

export function assetOut(a) {
  return {
    id: a.id,
    characterId: a.character_id,
    kind: a.kind,
    kindLabel: KIND_LABELS[a.kind] || a.kind,
    name: a.name,
    purpose: a.purpose,
    expression: a.expression,
    memo: a.memo,
    meta: parseJSON(a.meta, {}),
    mime: a.mime,
    size: a.size,
    originalName: a.original_name,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
  };
}

function cleanMeta(m, prev = {}) {
  if (!m || typeof m !== 'object') return prev;
  const out = { ...prev };
  for (const k of ['x', 'y', 'scale', 'volume']) if (m[k] !== undefined) out[k] = num(m[k]);
  if (m.loop !== undefined) out.loop = Boolean(m.loop);
  for (const k of ['license', 'generator', 'prompt']) if (m[k] !== undefined) out[k] = typeof m[k] === 'object' ? m[k] : str(m[k], 2000);
  return out;
}

/** 素材を参照している箇所の一覧 */
export function assetUsage(pid, assetId) {
  const like = `%${assetId}%`;
  const usage = [];
  for (const s of all('SELECT id, name FROM scenes WHERE project_id = ? AND data LIKE ?', pid, like)) usage.push({ type: 'scene', id: s.id, label: `シーン「${s.name}」` });
  for (const d of all('SELECT id, title FROM documents WHERE project_id = ? AND attachments LIKE ?', pid, like)) usage.push({ type: 'document', id: d.id, label: `資料「${d.title}」の添付` });
  for (const c of all('SELECT id, name FROM characters WHERE project_id = ? AND data LIKE ?', pid, like)) usage.push({ type: 'character', id: c.id, label: `キャラクター「${c.name}」` });
  const p = get('SELECT thumbnail_asset_id, settings FROM projects WHERE id = ?', pid);
  if (p.thumbnail_asset_id === assetId) usage.push({ type: 'project', id: pid, label: '作品のサムネイル' });
  const s = parseJSON(p.settings, {});
  if (s.titleBgAssetId === assetId) usage.push({ type: 'project', id: pid, label: 'タイトル画面の背景' });
  if (s.titleBgmAssetId === assetId) usage.push({ type: 'project', id: pid, label: 'タイトル画面のBGM' });
  return usage;
}

r.get('/projects/:pid/assets', requireRole('viewer'), (req, res) => {
  const rows = all('SELECT * FROM assets WHERE project_id = ? ORDER BY kind, sort, created_at', req.project.id);
  res.json({ items: rows.map(assetOut), kinds: KIND_LABELS });
});

r.post('/projects/:pid/assets', requireRole('editor'), upload.single('file'), h((req, res) => {
  const pid = req.project.id;
  if (!req.file) throw bad('ファイルを選択してください');
  const kind = str(req.body.kind, 20);
  if (!ASSET_KINDS.includes(kind)) throw bad('素材の種類が不正です');
  const info = validateUpload(req.file.buffer, kind);
  const characterId = req.body.characterId ? getOwned('characters', req.body.characterId, pid).id : null;
  const original = Buffer.from(req.file.originalname || '', 'latin1').toString('utf8');
  const name = str(req.body.name, 100).trim() || original.replace(/\.[^.]+$/, '') || KIND_LABELS[kind];
  const meta = cleanMeta(req.body.meta ? parseJSON(req.body.meta, {}) : {}, kind === 'bgm' ? { loop: true, volume: 80 } : kind === 'sprite' || kind === 'expression' ? { x: 50, y: 0, scale: 90 } : {});
  const key = saveFile(pid, req.file.buffer, info.ext);
  const id = newId();
  const t = now();
  try {
    run(
      'INSERT INTO assets (id, project_id, character_id, kind, name, purpose, expression, memo, meta, mime, size, storage_key, original_name, sort, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, pid, characterId, kind, name, str(req.body.purpose, 200), str(req.body.expression, 50), str(req.body.memo, 2000), JSON.stringify(meta),
      info.mime, req.file.size, key, original.slice(0, 200), t, req.user.id, t, t,
    );
  } catch (e) {
    deleteFileIfUnused(key);
    throw e;
  }
  logActivity(pid, req.user.id, '素材をアップロード', 'asset', id, `${KIND_LABELS[kind]}「${name}」`);
  touchProject(pid);
  res.json({ item: assetOut(get('SELECT * FROM assets WHERE id = ?', id)) });
}));

r.patch('/projects/:pid/assets/:id', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const a = getOwned('assets', req.params.id, pid);
  const b = req.body;
  let kind = a.kind;
  if (b.kind !== undefined) {
    if (!ASSET_KINDS.includes(b.kind)) throw bad('素材の種類が不正です');
    const isImg = a.mime.startsWith('image/');
    const toImg = ['sprite', 'expression', 'background', 'image'].includes(b.kind);
    if (isImg !== toImg) throw bad('画像と音声の種類は相互に変更できません');
    kind = b.kind;
  }
  const characterId = b.characterId !== undefined ? (b.characterId ? getOwned('characters', b.characterId, pid).id : null) : a.character_id;
  run(
    'UPDATE assets SET kind = ?, character_id = ?, name = ?, purpose = ?, expression = ?, memo = ?, meta = ?, updated_at = ? WHERE id = ?',
    kind, characterId,
    b.name !== undefined ? str(b.name, 100).trim() || a.name : a.name,
    b.purpose !== undefined ? str(b.purpose, 200) : a.purpose,
    b.expression !== undefined ? str(b.expression, 50) : a.expression,
    b.memo !== undefined ? str(b.memo, 2000) : a.memo,
    JSON.stringify(cleanMeta(b.meta, parseJSON(a.meta, {}))),
    now(), a.id,
  );
  touchProject(pid);
  res.json({ item: assetOut(get('SELECT * FROM assets WHERE id = ?', a.id)) });
}));

// ファイルの差し替え（IDは変わらないのでシナリオ側の参照は壊れない）
r.put('/projects/:pid/assets/:id/file', requireRole('editor'), upload.single('file'), h((req, res) => {
  const pid = req.project.id;
  const a = getOwned('assets', req.params.id, pid);
  if (!req.file) throw bad('ファイルを選択してください');
  const info = validateUpload(req.file.buffer, a.kind);
  const key = saveFile(pid, req.file.buffer, info.ext);
  const original = Buffer.from(req.file.originalname || '', 'latin1').toString('utf8');
  run('UPDATE assets SET storage_key = ?, mime = ?, size = ?, original_name = ?, updated_at = ? WHERE id = ?', key, info.mime, req.file.size, original.slice(0, 200), now(), a.id);
  deleteFileIfUnused(a.storage_key);
  logActivity(pid, req.user.id, '素材を差し替え', 'asset', a.id, a.name);
  touchProject(pid);
  res.json({ item: assetOut(get('SELECT * FROM assets WHERE id = ?', a.id)) });
}));

r.get('/projects/:pid/assets/:id/usage', requireRole('viewer'), (req, res) => {
  const a = getOwned('assets', req.params.id, req.project.id);
  res.json({ usage: assetUsage(req.project.id, a.id) });
});

r.delete('/projects/:pid/assets/:id', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const a = getOwned('assets', req.params.id, pid);
  const usage = assetUsage(pid, a.id);
  if (usage.length && !req.body?.force) {
    return res.status(409).json({ error: 'この素材は使用中です', usage });
  }
  tx(() => {
    run('DELETE FROM assets WHERE id = ?', a.id);
    if (req.project.thumbnail_asset_id === a.id) run('UPDATE projects SET thumbnail_asset_id = NULL WHERE id = ?', pid);
    logActivity(pid, req.user.id, '素材を削除', 'asset', a.id, a.name, usage.length ? `使用箇所 ${usage.length} 件` : '');
    touchProject(pid);
  });
  deleteFileIfUnused(a.storage_key);
  res.json({ ok: true });
}));

// 素材ファイルの配信（作品メンバーのみ。非公開作品の素材は直接URLを知っていても取得できない）
r.get('/projects/:pid/assets/:id/file', requireRole('viewer'), h((req, res) => {
  const a = getOwned('assets', req.params.id, req.project.id);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.type(a.mime);
  res.sendFile(filePath(a.storage_key), { dotfiles: 'deny' });
}));

export default r;
