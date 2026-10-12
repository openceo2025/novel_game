import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { all, parseJSON } from './db.js';
import { bad } from './util.js';

/**
 * ファイルの先頭バイトから実際の形式を判定する（拡張子や Content-Type の偽装対策）
 */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const hex = buf.subarray(0, 12).toString('hex');
  const ascii = buf.subarray(0, 12).toString('latin1');
  if (hex.startsWith('89504e470d0a1a0a')) return { mime: 'image/png', ext: 'png', type: 'image' };
  if (hex.startsWith('ffd8ff')) return { mime: 'image/jpeg', ext: 'jpg', type: 'image' };
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp', type: 'image' };
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WAVE') return { mime: 'audio/wav', ext: 'wav', type: 'audio' };
  if (ascii.startsWith('OggS')) return { mime: 'audio/ogg', ext: 'ogg', type: 'audio' };
  if (ascii.startsWith('ID3')) return { mime: 'audio/mpeg', ext: 'mp3', type: 'audio' };
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { mime: 'audio/mpeg', ext: 'mp3', type: 'audio' };
  if (ascii.slice(4, 8) === 'ftyp') return { mime: 'audio/mp4', ext: 'm4a', type: 'audio' };
  return null;
}

export const IMAGE_KINDS = ['sprite', 'expression', 'background', 'image'];
export const AUDIO_KINDS = ['bgm', 'se', 'audio'];
export const ASSET_KINDS = [...IMAGE_KINDS, ...AUDIO_KINDS];

/** アップロード内容を検証し、{mime, ext} を返す */
export function validateUpload(buf, kind) {
  const info = sniff(buf);
  if (!info) throw bad('対応していないファイル形式です（画像: PNG/JPG/JPEG/WebP、音声: MP3/OGG/WAV/M4A）');
  if (IMAGE_KINDS.includes(kind) && info.type !== 'image') throw bad('この種類には画像ファイル（PNG/JPG/JPEG/WebP）を指定してください');
  if (AUDIO_KINDS.includes(kind) && info.type !== 'audio') throw bad('この種類には音声ファイル（MP3/OGG/WAV/M4A）を指定してください');
  const limit = (info.type === 'image' ? config.maxImageMB : config.maxAudioMB) * 1024 * 1024;
  if (buf.length > limit) throw bad(`ファイルサイズが上限（${info.type === 'image' ? config.maxImageMB : config.maxAudioMB}MB）を超えています`);
  return info;
}

export function saveFile(projectId, buf, ext) {
  const key = `${projectId}/${crypto.randomUUID()}.${ext}`;
  const full = filePath(key);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf);
  return key;
}

export function filePath(key) {
  const full = path.resolve(config.storageDir, key);
  if (!full.startsWith(path.resolve(config.storageDir) + path.sep)) throw bad('invalid storage key');
  return full;
}

/** 公開中スナップショットから参照されているストレージキー一覧 */
function publishedKeys() {
  const keys = new Set();
  for (const r of all('SELECT published_snapshot FROM projects WHERE published_snapshot IS NOT NULL')) {
    const snap = parseJSON(r.published_snapshot, null);
    for (const a of Object.values(snap?.assets || {})) if (a.storage_key) keys.add(a.storage_key);
  }
  return keys;
}

/** 現行素材・公開スナップショットのいずれからも参照されていないファイルだけ削除する */
export function deleteFileIfUnused(key) {
  if (!key) return;
  const inAssets = all('SELECT 1 FROM assets WHERE storage_key = ? LIMIT 1', key).length > 0;
  if (inAssets || publishedKeys().has(key)) return;
  try {
    fs.unlinkSync(filePath(key));
  } catch {}
}

/** どこからも参照されない孤立ファイルを掃除（作品削除後など） */
export function sweepOrphanFiles() {
  const used = new Set(all('SELECT storage_key FROM assets').map((r) => r.storage_key));
  for (const k of publishedKeys()) used.add(k);
  if (!fs.existsSync(config.storageDir)) return 0;
  let removed = 0;
  for (const dir of fs.readdirSync(config.storageDir)) {
    const d = path.join(config.storageDir, dir);
    if (!fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d)) {
      const key = `${dir}/${f}`;
      if (!used.has(key)) {
        fs.unlinkSync(path.join(d, f));
        removed++;
      }
    }
    if (fs.readdirSync(d).length === 0) fs.rmdirSync(d);
  }
  return removed;
}
