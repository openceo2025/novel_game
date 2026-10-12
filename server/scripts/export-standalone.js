// 公開中のゲームを、素材を埋め込んだ1つのHTMLファイルに書き出す（サーバーなしで遊べる単体版）
// 使い方: npm run export-standalone -- <作品ID> <出力先.html>
// 事前に `npx vite build --config vite.standalone.config.js` でプレイヤーをビルドしておく
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { get, parseJSON } from '../db.js';
import { filePath } from '../storage.js';

const [pid, out] = process.argv.slice(2);
if (!pid || !out) {
  console.log('使い方: npm run export-standalone -- <作品ID> <出力先.html>');
  process.exit(1);
}
const p = get('SELECT * FROM projects WHERE id = ?', pid);
if (!p) throw new Error('作品が見つかりません');
const snap = parseJSON(p.published_snapshot, null);
if (!snap) throw new Error('この作品は公開されていません。先に公開してください（公開版の内容を書き出します）');

const dist = path.join(config.root, 'web', 'dist-standalone');
const js = fs.readFileSync(path.join(dist, 'player.js'), 'utf8');
const css = fs.readFileSync(path.join(dist, 'player.css'), 'utf8');

// 素材を data: URI に変換して埋め込む（公開スナップショットに含まれる素材のみ）
const assets = {};
let bytes = 0;
for (const [id, a] of Object.entries(snap.assets)) {
  const buf = fs.readFileSync(filePath(a.storage_key));
  bytes += buf.length;
  const { storage_key, ...rest } = a;
  void storage_key;
  assets[id] = { ...rest, url: `data:${a.mime};base64,${buf.toString('base64')}` };
}
const game = { ...snap, assets };
// </script> などでHTMLが壊れないよう < をエスケープ
const json = JSON.stringify(game).replace(/</g, '\\u003c');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const html = `<title>${esc(p.title)}</title>
<style>
/* 単体プレイヤー: 夜の教室のような暗いステージに固定（ライト/ダーク共通の単一テーマ） */
:root { --stage-ink: #0b0912; --stage-text: #f4f0ff; color-scheme: dark; }
html, body { height: 100%; }
body { margin: 0; background: var(--stage-ink); color: var(--stage-text); }
${css}
body { background: var(--stage-ink); }
</style>
<div id="ngs-root"></div>
<script type="application/json" id="ngs-game">${json}</script>
<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>
`;
fs.writeFileSync(out, html);
console.log(`書き出しました: ${out}（${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB、素材 ${Object.keys(assets).length} 件 / ${(bytes / 1024 / 1024).toFixed(2)} MB）`);
