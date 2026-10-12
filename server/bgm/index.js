import { config } from '../config.js';
import { compose, GENRES, MOODS } from './procedural.js';

const EN = {
  genre: { piano: 'solo piano', ambient: 'ambient soundscape', orchestral: 'orchestral strings', lofi: 'lo-fi hip hop', chiptune: '8-bit chiptune', pop: 'light pop', battle: 'intense battle music' },
  mood: { calm: 'calm, peaceful', happy: 'cheerful, bright', sad: 'sad, melancholic', tense: 'tense, urgent', mysterious: 'mysterious, ethereal', romantic: 'romantic, tender', epic: 'epic, heroic' },
};

export function buildPrompt(p) {
  const parts = [EN.genre[p.genre], EN.mood[p.mood], `${p.tempo} bpm`, 'visual novel background music', 'seamless loop', 'instrumental'];
  if (p.prompt) parts.unshift(p.prompt);
  return parts.filter(Boolean).join(', ');
}

export function providers() {
  return [
    {
      id: 'builtin',
      label: '内蔵ジェネレーター（ルールベース自動作曲・AI不使用）',
      available: true,
      note: '外部サービス不要。音楽理論ルールと乱数で作曲し、ループ可能なWAVを生成します。指示文は雰囲気の推定にのみ使われます。',
      terms: {
        commercial: true,
        summary: 'このアプリ内のプログラムで生成した音源です。商用・非商用を問わず自由に利用・改変できます（クレジット表記不要）。',
        url: null,
      },
    },
    {
      id: 'replicate',
      label: 'AI生成：Meta MusicGen（Replicate経由）',
      available: Boolean(config.replicate.token),
      note: config.replicate.token
        ? '指示文（英語推奨）とジャンル・雰囲気・テンポから、AIで楽曲を生成します。生成には数十秒〜数分かかり、Replicateの利用料金が発生します。'
        : 'サーバーの環境変数 REPLICATE_API_TOKEN が未設定のため利用できません（README の手順を参照）。',
      terms: {
        commercial: false,
        summary: 'MusicGen のモデル重みは CC-BY-NC 4.0 ライセンスで公開されており、生成物の商用利用は認められない可能性が高いです。商用作品で使う場合は必ず最新の利用規約を確認してください。Replicate の利用規約も適用されます。',
        url: 'https://github.com/facebookresearch/audiocraft/blob/main/LICENSE_weights',
      },
    },
  ];
}

export { GENRES, MOODS };

/** 内蔵ジェネレーターで生成（同期） */
export function generateBuiltin(params) {
  return compose(params);
}

// ---- Replicate ----
async function rep(path, init = {}) {
  const res = await fetch(`https://api.replicate.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.replicate.token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.detail || body?.title || `Replicate API エラー (${res.status})`);
  return body;
}

export async function startReplicate(params) {
  const input = {
    prompt: buildPrompt(params),
    duration: Math.max(5, Math.min(30, Math.round(params.duration))),
    model_version: 'stereo-large',
    output_format: 'mp3',
    normalization_strategy: 'peak',
  };
  const body = config.replicate.version
    ? await rep('/predictions', { method: 'POST', body: JSON.stringify({ version: config.replicate.version, input }) })
    : await rep(`/models/${config.replicate.model}/predictions`, { method: 'POST', body: JSON.stringify({ input }) });
  return body.id;
}

/** @returns {status: 'running'|'done'|'failed', buffer?, error?} */
export async function pollReplicate(externalId) {
  const p = await rep(`/predictions/${encodeURIComponent(externalId)}`);
  if (p.status === 'succeeded') {
    const url = Array.isArray(p.output) ? p.output[0] : p.output;
    const res = await fetch(url);
    if (!res.ok) throw new Error('生成された音声のダウンロードに失敗しました');
    return { status: 'done', buffer: Buffer.from(await res.arrayBuffer()) };
  }
  if (p.status === 'failed' || p.status === 'canceled') return { status: 'failed', error: p.error || '生成に失敗しました' };
  return { status: 'running' };
}
