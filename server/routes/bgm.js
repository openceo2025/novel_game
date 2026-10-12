import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { config } from '../config.js';
import { get, all, run, newId, now, parseJSON } from '../db.js';
import { requireRole, getOwned } from '../permissions.js';
import { h, bad, str, num, rateLimiter } from '../util.js';
import { logActivity } from '../history.js';
import { touchProject } from '../projectData.js';
import { saveFile, sniff } from '../storage.js';
import { providers, generateBuiltin, startReplicate, pollReplicate, buildPrompt, GENRES, MOODS } from '../bgm/index.js';
import { suggestFromText } from '../bgm/procedural.js';
import { assetOut } from './assets.js';

const r = Router();
const limitGen = rateLimiter({ windowMs: 60 * 60_000, max: 60 });

function tmpPath(name) {
  return path.join(config.tmpDir, path.basename(name));
}

function jobOut(j, pid) {
  const params = parseJSON(j.params, {});
  return {
    id: j.id, provider: j.provider, params, status: j.status, error: j.error, createdAt: j.created_at,
    audioUrl: j.status === 'done' ? `/api/projects/${pid}/bgm/jobs/${j.id}/audio?t=${j.updated_at}` : null,
  };
}

function cleanParams(b) {
  return {
    genre: GENRES[b.genre] ? b.genre : 'piano',
    mood: MOODS[b.mood] ? b.mood : 'calm',
    tempo: Math.max(50, Math.min(180, Math.round(num(b.tempo, 90)))),
    duration: Math.max(8, Math.min(180, Math.round(num(b.duration, 30)))),
    prompt: str(b.prompt, 500),
    seed: b.seed !== undefined && b.seed !== '' ? Math.floor(num(b.seed, 0)) : Math.floor(Math.random() * 1e9),
  };
}

r.get('/projects/:pid/bgm/options', requireRole('editor'), (req, res) => {
  res.json({ providers: providers(), genres: GENRES, moods: MOODS });
});

// シーン本文から雰囲気・ジャンル・テンポを提案
r.post('/projects/:pid/bgm/suggest', requireRole('editor'), h((req, res) => {
  let text = str(req.body.text, 20000);
  if (req.body.sceneId) {
    const s = getOwned('scenes', req.body.sceneId, req.project.id);
    const d = parseJSON(s.data, {});
    text += ` ${s.name} ` + (d.steps || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  }
  const sug = suggestFromText(text);
  res.json({ ...sug, prompt: buildPrompt({ ...sug, prompt: '' }) });
}));

r.post('/projects/:pid/bgm/jobs', requireRole('editor'), h(async (req, res) => {
  limitGen(req.user.id);
  const pid = req.project.id;
  const prov = providers().find((p) => p.id === req.body.provider);
  if (!prov) throw bad('生成方式が不正です');
  if (!prov.available) throw bad(prov.note);
  const params = cleanParams(req.body);
  if (prov.id === 'builtin' && params.prompt) Object.assign(params, { ...suggestFromText(params.prompt), ...pick(req.body) });
  const id = newId();
  const t = now();
  run('INSERT INTO bgm_jobs (id, project_id, user_id, provider, params, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, pid, req.user.id, prov.id, JSON.stringify(params), 'running', t, t);
  try {
    if (prov.id === 'builtin') {
      const out = generateBuiltin(params);
      const file = `${id}.${out.ext}`;
      fs.writeFileSync(tmpPath(file), out.buffer);
      run("UPDATE bgm_jobs SET status = 'done', tmp_file = ?, mime = ?, updated_at = ? WHERE id = ?", file, out.mime, now(), id);
    } else {
      const ext = await startReplicate(params);
      run('UPDATE bgm_jobs SET external_id = ?, updated_at = ? WHERE id = ?', ext, now(), id);
    }
  } catch (e) {
    run("UPDATE bgm_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", String(e.message).slice(0, 500), now(), id);
  }
  res.json({ job: jobOut(get('SELECT * FROM bgm_jobs WHERE id = ?', id), pid) });
}));

// 明示的に指定されたフォームの値は推定より優先する
function pick(b) {
  const o = {};
  if (b.genreExplicit && GENRES[b.genre]) o.genre = b.genre;
  if (b.moodExplicit && MOODS[b.mood]) o.mood = b.mood;
  if (b.tempoExplicit) o.tempo = Math.max(50, Math.min(180, Math.round(num(b.tempo, 90))));
  return o;
}

r.get('/projects/:pid/bgm/jobs', requireRole('editor'), (req, res) => {
  const rows = all("SELECT * FROM bgm_jobs WHERE project_id = ? AND user_id = ? AND status != 'saved' ORDER BY created_at DESC LIMIT 20", req.project.id, req.user.id);
  res.json({ jobs: rows.map((j) => jobOut(j, req.project.id)) });
});

r.get('/projects/:pid/bgm/jobs/:id', requireRole('editor'), h(async (req, res) => {
  const pid = req.project.id;
  let j = getOwned('bgm_jobs', req.params.id, pid);
  if (j.status === 'running' && j.provider === 'replicate' && j.external_id) {
    try {
      const p = await pollReplicate(j.external_id);
      if (p.status === 'done') {
        const info = sniff(p.buffer);
        const ext = info?.ext || 'mp3';
        const file = `${j.id}.${ext}`;
        fs.writeFileSync(tmpPath(file), p.buffer);
        run("UPDATE bgm_jobs SET status = 'done', tmp_file = ?, mime = ?, updated_at = ? WHERE id = ?", file, info?.mime || 'audio/mpeg', now(), j.id);
      } else if (p.status === 'failed') {
        run("UPDATE bgm_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", p.error, now(), j.id);
      }
    } catch (e) {
      run("UPDATE bgm_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", String(e.message).slice(0, 500), now(), j.id);
    }
    j = get('SELECT * FROM bgm_jobs WHERE id = ?', j.id);
  }
  res.json({ job: jobOut(j, pid) });
}));

r.get('/projects/:pid/bgm/jobs/:id/audio', requireRole('editor'), h((req, res) => {
  const j = getOwned('bgm_jobs', req.params.id, req.project.id);
  if (j.status !== 'done' || !j.tmp_file) throw bad('まだ生成が完了していません');
  res.type(j.mime || 'audio/wav');
  res.sendFile(tmpPath(j.tmp_file));
}));

// 生成結果を素材（BGM）として保存
r.post('/projects/:pid/bgm/jobs/:id/save', requireRole('editor'), h((req, res) => {
  const pid = req.project.id;
  const j = getOwned('bgm_jobs', req.params.id, pid);
  if (j.status !== 'done' || !j.tmp_file) throw bad('保存できる生成結果がありません');
  const buf = fs.readFileSync(tmpPath(j.tmp_file));
  const info = sniff(buf);
  if (!info || info.type !== 'audio') throw bad('生成結果の形式が不正です');
  const params = parseJSON(j.params, {});
  const prov = providers().find((p) => p.id === j.provider);
  const key = saveFile(pid, buf, info.ext);
  const id = newId();
  const t = now();
  const name = str(req.body.name, 100).trim() || `生成BGM（${MOODS[params.mood] || ''}・${GENRES[params.genre] || ''}）`;
  const meta = {
    loop: true,
    volume: 80,
    generator: prov?.label || j.provider,
    prompt: j.provider === 'replicate' ? buildPrompt(params) : params.prompt || '',
    params,
    license: prov?.terms || null,
  };
  run(
    'INSERT INTO assets (id, project_id, character_id, kind, name, purpose, expression, memo, meta, mime, size, storage_key, original_name, sort, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, pid, null, 'bgm', name, str(req.body.purpose, 200), '', str(req.body.memo, 2000), JSON.stringify(meta), info.mime, buf.length, key, `${name}.${info.ext}`, t, req.user.id, t, t,
  );
  fs.rmSync(tmpPath(j.tmp_file), { force: true });
  run("UPDATE bgm_jobs SET status = 'saved', tmp_file = NULL, updated_at = ? WHERE id = ?", t, j.id);
  logActivity(pid, req.user.id, 'BGMを生成して素材に保存', 'asset', id, name, prov?.label);
  touchProject(pid);
  res.json({ item: assetOut(get('SELECT * FROM assets WHERE id = ?', id)) });
}));

r.delete('/projects/:pid/bgm/jobs/:id', requireRole('editor'), h((req, res) => {
  const j = getOwned('bgm_jobs', req.params.id, req.project.id);
  if (j.tmp_file) fs.rmSync(tmpPath(j.tmp_file), { force: true });
  run('DELETE FROM bgm_jobs WHERE id = ?', j.id);
  res.json({ ok: true });
}));

/** 24時間以上前の未保存の生成結果を削除 */
export function cleanupBgmJobs() {
  const old = all("SELECT id, tmp_file FROM bgm_jobs WHERE created_at < ? AND status != 'saved'", now() - 86400_000);
  for (const j of old) {
    if (j.tmp_file) fs.rmSync(tmpPath(j.tmp_file), { force: true });
    run('DELETE FROM bgm_jobs WHERE id = ?', j.id);
  }
  run("DELETE FROM bgm_jobs WHERE status = 'saved' AND created_at < ?", now() - 86400_000);
}

export default r;
