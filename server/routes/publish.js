import crypto from 'node:crypto';
import { Router } from 'express';
import { get, all, run, now, parseJSON } from '../db.js';
import { requireRole } from '../permissions.js';
import { h, bad, notFound, str } from '../util.js';
import { logActivity } from '../history.js';
import { defaultSettings } from '../projectData.js';
import { filePath, sweepOrphanFiles } from '../storage.js';
import { baseUrl } from './members.js';
import { analyzeGraph, normalizeSceneData, sceneAssetIds } from '../../shared/graph.js';

const r = Router();

/**
 * ゲーム実行用データを組み立てる。設定資料やキャラクタープロフィールは含めない
 * （公開ゲームから非公開の制作データが漏れないように）。
 */
export function buildBundle(projectId) {
  const p = get('SELECT * FROM projects WHERE id = ?', projectId);
  const settings = { ...defaultSettings(), ...parseJSON(p.settings, {}) };
  const scenes = all('SELECT id, name, node_type, data FROM scenes WHERE project_id = ? ORDER BY sort', projectId).map((s) => {
    const data = normalizeSceneData(parseJSON(s.data, {}));
    delete data.memo;
    return { id: s.id, name: s.name, node_type: s.node_type, data };
  });
  const characters = all('SELECT id, name, data FROM characters WHERE project_id = ?', projectId).map((c) => {
    const d = parseJSON(c.data, {});
    return { id: c.id, name: d.displayName || c.name, color: d.color || '' };
  });
  const used = new Set();
  for (const s of scenes) for (const id of sceneAssetIds(s.data)) used.add(id);
  for (const k of ['titleBgAssetId', 'titleBgmAssetId']) if (settings[k]) used.add(settings[k]);
  const assets = {};
  for (const a of all('SELECT * FROM assets WHERE project_id = ?', projectId)) {
    if (!used.has(a.id)) continue;
    const m = parseJSON(a.meta, {});
    assets[a.id] = {
      id: a.id, kind: a.kind, name: a.name, characterId: a.character_id, expression: a.expression, mime: a.mime,
      meta: { x: m.x, y: m.y, scale: m.scale, loop: m.loop, volume: m.volume },
      v: a.updated_at, storage_key: a.storage_key,
    };
  }
  const start = scenes.find((s) => s.node_type === 'start');
  return {
    project: { id: p.id, title: p.title, synopsis: p.synopsis, genre: p.genre },
    settings: {
      variables: settings.variables, titleBgAssetId: settings.titleBgAssetId, titleBgmAssetId: settings.titleBgmAssetId,
      textSpeed: settings.textSpeed, autoWait: settings.autoWait, messageStyle: settings.messageStyle,
    },
    startSceneId: start?.id ?? null,
    scenes,
    characters,
    assets,
    builtAt: Date.now(),
  };
}

function withUrls(bundle, urlFor) {
  const assets = {};
  for (const [id, a] of Object.entries(bundle.assets)) {
    const { storage_key, ...rest } = a;
    assets[id] = { ...rest, url: urlFor(a) };
  }
  return { ...bundle, assets };
}

function missingAssetWarnings(bundle, projectId) {
  const warnings = [];
  for (const s of bundle.scenes) {
    for (const id of sceneAssetIds(s.data)) {
      if (!bundle.assets[id]) warnings.push({ level: 'error', sceneId: s.id, message: `「${s.name}」で削除済みの素材が使われています` });
    }
  }
  void projectId;
  return warnings;
}

// 制作中データでのプレビュー（メンバーのみ）
r.get('/projects/:pid/game', requireRole('viewer'), (req, res) => {
  const pid = req.project.id;
  const bundle = buildBundle(pid);
  res.json({ game: withUrls(bundle, (a) => `/api/projects/${pid}/assets/${a.id}/file?v=${a.v}`) });
});

r.get('/projects/:pid/validate', requireRole('viewer'), (req, res) => {
  const bundle = buildBundle(req.project.id);
  const { warnings } = analyzeGraph(bundle.scenes, bundle.settings.variables);
  res.json({ warnings: [...warnings, ...missingAssetWarnings(bundle, req.project.id)] });
});

function publishStatus(req) {
  const p = get('SELECT * FROM projects WHERE id = ?', req.project.id);
  const snap = parseJSON(p.published_snapshot, null);
  return {
    visibility: p.visibility,
    slug: p.publish_slug,
    url: p.visibility === 'public' && p.publish_slug ? `${baseUrl(req)}/play/${p.publish_slug}` : null,
    publishedAt: p.published_at,
    publishedByName: p.published_by ? get('SELECT name FROM users WHERE id = ?', p.published_by)?.name : null,
    hasUnpublishedChanges: p.visibility === 'public' && p.updated_at > (p.published_at || 0),
    publishedSceneCount: snap?.scenes?.length ?? 0,
    publishedAssetCount: snap ? Object.keys(snap.assets || {}).length : 0,
  };
}

r.get('/projects/:pid/publish', requireRole('viewer'), (req, res) => {
  res.json(publishStatus(req));
});

const newSlug = () => crypto.randomBytes(9).toString('base64url');

r.post('/projects/:pid/publish', requireRole('admin'), h((req, res) => {
  if (req.body.confirm !== true) throw bad('公開確認が必要です');
  const pid = req.project.id;
  const bundle = buildBundle(pid);
  const { warnings } = analyzeGraph(bundle.scenes, bundle.settings.variables);
  const issues = [...warnings, ...missingAssetWarnings(bundle, pid)];
  if (!bundle.startSceneId) throw bad('開始ノードがないため公開できません');
  if (issues.some((w) => w.level === 'error') && req.body.acceptWarnings !== true) {
    return res.status(422).json({ error: 'シナリオにエラーがあります。内容を確認してください', warnings: issues });
  }
  const slug = req.project.publish_slug || newSlug();
  const t = now();
  const wasPublic = req.project.visibility === 'public';
  run(
    "UPDATE projects SET visibility = 'public', publish_slug = ?, published_snapshot = ?, published_at = ?, published_by = ? WHERE id = ?",
    slug, JSON.stringify(bundle), t, req.user.id, pid,
  );
  logActivity(pid, req.user.id, wasPublic ? 'ゲームを再公開（更新）' : 'ゲームを公開', 'project', pid, req.project.title);
  sweepOrphanFiles();
  res.json(publishStatus(req));
}));

r.post('/projects/:pid/unpublish', requireRole('admin'), h((req, res) => {
  const pid = req.project.id;
  run("UPDATE projects SET visibility = 'private', published_snapshot = NULL WHERE id = ?", pid);
  logActivity(pid, req.user.id, 'ゲームの公開を停止', 'project', pid, req.project.title);
  sweepOrphanFiles();
  res.json(publishStatus(req));
}));

// URLの無効化（新しいURLを発行し、旧URLではアクセスできなくする）
r.post('/projects/:pid/regenerate-url', requireRole('admin'), h((req, res) => {
  const pid = req.project.id;
  run('UPDATE projects SET publish_slug = ? WHERE id = ?', newSlug(), pid);
  logActivity(pid, req.user.id, '公開URLを再発行（旧URLを無効化）', 'project', pid, req.project.title);
  res.json(publishStatus(req));
}));

// ---- 公開ゲーム（ログイン不要） ----
function publicProject(slug) {
  const p = get("SELECT * FROM projects WHERE publish_slug = ? AND visibility = 'public' AND published_snapshot IS NOT NULL", str(slug, 64));
  if (!p) throw notFound('このゲームは公開されていないか、URLが無効です');
  return p;
}

r.get('/public/:slug', h((req, res) => {
  const p = publicProject(req.params.slug);
  const snap = parseJSON(p.published_snapshot, null);
  res.setHeader('Cache-Control', 'no-cache');
  res.json({ game: withUrls(snap, (a) => `/api/public/${p.publish_slug}/assets/${a.id}?v=${a.v}`), publishedAt: p.published_at });
}));

// 公開スナップショットに含まれる素材だけを配信する
r.get('/public/:slug/assets/:aid', h((req, res) => {
  const p = publicProject(req.params.slug);
  const snap = parseJSON(p.published_snapshot, null);
  const a = snap?.assets?.[req.params.aid];
  if (!a) throw notFound();
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type(a.mime);
  res.sendFile(filePath(a.storage_key));
}));

export default r;
