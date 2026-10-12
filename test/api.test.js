// APIの統合テスト: 一時データディレクトリでサーバーを起動し、主要な流れと権限チェックを検証する
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngs-test-'));
let proc;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, { raw = false, form = null } = {}) {
    const headers = { 'X-Requested-With': 'novel-game-studio' };
    if (this.cookie) headers.Cookie = this.cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    if (raw) return res;
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ...json };
  }
  get(u) { return this.req('GET', u); }
  post(u, b = {}) { return this.req('POST', u, b); }
  put(u, b) { return this.req('PUT', u, b); }
  patch(u, b) { return this.req('PATCH', u, b); }
  del(u, b) { return this.req('DELETE', u, b); }
  upload(u, fields, buf, name, method = 'POST') {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', new Blob([buf]), name);
    return this.req(method, u, undefined, { form });
  }
}

before(async () => {
  proc = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dataDir, BACKUP_DIR: path.join(dataDir, 'backups'), BACKUP_INTERVAL_HOURS: '0', ALLOW_SIGNUP: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + '/api/health')).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => { proc?.kill(); });

const A = new Client(), B = new Client(), C = new Client(), X = new Client(), anon = new Client();
let pid, assetId, assetId2, sceneId, startId, docId, charId;

test('登録・ログイン（最初の1人は登録可、以降は招待のみ）', async () => {
  let r = await A.post('/api/auth/register', { email: 'a@example.com', name: 'A', password: 'password-a' });
  assert.equal(r.status, 200);
  r = await X.post('/api/auth/register', { email: 'x@example.com', name: 'X', password: 'password-x' });
  assert.equal(r.status, 403, 'ALLOW_SIGNUP=false では招待なし登録は不可');
  r = await anon.post('/api/auth/login', { email: 'a@example.com', password: 'wrong' });
  assert.equal(r.status, 401);
  r = await A.get('/api/auth/me');
  assert.equal(r.user.email, 'a@example.com');
});

test('CSRFヘッダーなしの変更リクエストは拒否', async () => {
  const res = await fetch(BASE + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A.cookie }, body: '{"title":"x"}' });
  assert.equal(res.status, 403);
});

test('作品作成と初期データ', async () => {
  const r = await A.post('/api/projects', { title: 'テスト作品', genre: '恋愛' });
  assert.equal(r.status, 200);
  pid = r.project.id;
  const t = await A.get(`/api/projects/${pid}/tree`);
  assert.deepEqual(t.folders.map((f) => f.name), ['世界観・設定', 'メインストーリー', '個別ルート', 'キャラクター設定', 'お気に入りのセリフ', '素材']);
  startId = t.scenes.find((s) => s.node_type === 'start').id;
  sceneId = t.scenes.find((s) => s.node_type === 'scene').id;
});

test('画像アップロードの検証（形式偽装の拒否）と配信', async () => {
  let r = await A.upload(`/api/projects/${pid}/assets`, { kind: 'sprite', name: '立ち絵' }, Buffer.from('not an image at all....'), 'fake.png');
  assert.equal(r.status, 400);
  r = await A.upload(`/api/projects/${pid}/assets`, { kind: 'bgm' }, PNG, 'a.png');
  assert.equal(r.status, 400, 'BGMに画像は不可');
  r = await A.upload(`/api/projects/${pid}/assets`, { kind: 'sprite', name: '立ち絵', expression: '通常' }, PNG, 'a.png');
  assert.equal(r.status, 200);
  assetId = r.item.id;
  r = await A.upload(`/api/projects/${pid}/assets`, { kind: 'background', name: '未使用背景' }, PNG, 'b.png');
  assetId2 = r.item.id;
  const res = await A.req('GET', `/api/projects/${pid}/assets/${assetId}/file`, undefined, { raw: true });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
});

test('資料・キャラクター・シーンの作成と競合検知', async () => {
  let r = await A.post(`/api/projects/${pid}/documents`, { title: '世界観', body: '剣と魔法' });
  docId = r.item.id;
  r = await A.post(`/api/projects/${pid}/characters`, { name: 'ヒロイン', data: { age: '17', color: '#f0a' } });
  charId = r.item.id;
  const scene = (await A.get(`/api/projects/${pid}/scenes/${sceneId}`)).item;
  const v = scene.version;
  r = await A.put(`/api/projects/${pid}/scenes/${sceneId}`, {
    version: v,
    data: { ...scene.data, steps: [{ id: 's1', type: 'show', characterId: charId, assetId, position: 'center' }, { id: 's2', type: 'text', speaker: 'ヒロイン', text: 'こんにちは' }] },
  });
  assert.equal(r.status, 200);
  // 古い版で保存しようとすると 409 と現在の内容が返る
  r = await A.put(`/api/projects/${pid}/scenes/${sceneId}`, { version: v, name: '上書き' });
  assert.equal(r.status, 409);
  assert.equal(r.current.data.steps.length, 2);
  r = await A.put(`/api/projects/${pid}/scenes/${sceneId}`, { version: v, name: '強制上書き', force: true });
  assert.equal(r.status, 200);
  const usage = await A.get(`/api/projects/${pid}/assets/${assetId}/usage`);
  assert.equal(usage.usage.length, 1);
  r = await A.del(`/api/projects/${pid}/assets/${assetId}`, {});
  assert.equal(r.status, 409, '使用中の素材は確認なしで削除できない');
});

let inviteLinkB;
test('招待と作品単位の権限', async () => {
  let r = await A.post(`/api/projects/${pid}/invites`, { email: 'b@example.com', role: 'editor' });
  assert.equal(r.status, 200);
  inviteLinkB = r.link.split('/invite/')[1];
  const r2 = await A.post(`/api/projects/${pid}/invites`, { email: 'c@example.com', role: 'viewer' });
  const tokenC = r2.link.split('/invite/')[1];

  // 招待経由なら登録可能。招待先と違うメールでは不可
  r = await B.post('/api/auth/register', { email: 'other@example.com', name: 'B', password: 'password-b', inviteToken: inviteLinkB });
  assert.equal(r.status, 403);
  r = await B.post('/api/auth/register', { email: 'b@example.com', name: 'B', password: 'password-b', inviteToken: inviteLinkB });
  assert.equal(r.status, 200);
  assert.equal(r.projectId, pid);
  r = await C.post('/api/auth/register', { email: 'c@example.com', name: 'C', password: 'password-c', inviteToken: tokenC });
  assert.equal(r.status, 200);

  // 編集メンバーは編集可、閲覧メンバーは閲覧のみ
  const doc = (await B.get(`/api/projects/${pid}/documents/${docId}`)).item;
  r = await B.put(`/api/projects/${pid}/documents/${docId}`, { version: doc.version, body: 'Bが編集' });
  assert.equal(r.status, 200);
  r = await C.get(`/api/projects/${pid}/documents/${docId}`);
  assert.equal(r.item.body, 'Bが編集');
  r = await C.put(`/api/projects/${pid}/documents/${docId}`, { version: r.item.version, body: 'Cが編集' });
  assert.equal(r.status, 403);
  r = await C.upload(`/api/projects/${pid}/assets`, { kind: 'image' }, PNG, 'c.png');
  assert.equal(r.status, 403);
  r = await B.post(`/api/projects/${pid}/invites`, { email: 'z@example.com', role: 'editor' });
  assert.equal(r.status, 403, '編集メンバーは招待不可');
  r = await B.post(`/api/projects/${pid}/publish`, { confirm: true });
  assert.equal(r.status, 403, '編集メンバーは公開不可');

  // 権限変更
  const cId = (await A.get(`/api/projects/${pid}/members`)).members.find((m) => m.name === 'C').id;
  r = await A.patch(`/api/projects/${pid}/members/${cId}`, { role: 'editor' });
  assert.equal(r.status, 200);
  const d2 = (await C.get(`/api/projects/${pid}/documents/${docId}`)).item;
  r = await C.put(`/api/projects/${pid}/documents/${docId}`, { version: d2.version, body: 'Cも編集可能に' });
  assert.equal(r.status, 200);
  // 最後の管理者は降格できない
  const aId = (await A.get('/api/auth/me')).user.id;
  r = await A.patch(`/api/projects/${pid}/members/${aId}`, { role: 'editor' });
  assert.equal(r.status, 400);
  // メンバー削除で作品データは消えない
  r = await A.del(`/api/projects/${pid}/members/${cId}`, {});
  assert.equal(r.status, 200);
  r = await C.get(`/api/projects/${pid}/documents/${docId}`);
  assert.equal(r.status, 404);
  r = await A.get(`/api/projects/${pid}/documents/${docId}`);
  assert.equal(r.item.body, 'Cも編集可能に');
});

test('非メンバー・未ログインは非公開作品と素材にアクセスできない', async () => {
  // C は削除済み（非メンバー）
  for (const url of [`/api/projects/${pid}`, `/api/projects/${pid}/tree`, `/api/projects/${pid}/documents/${docId}`, `/api/projects/${pid}/game`]) {
    assert.equal((await C.get(url)).status, 404, url);
    assert.equal((await anon.get(url)).status, 401, url);
  }
  const res = await C.req('GET', `/api/projects/${pid}/assets/${assetId}/file`, undefined, { raw: true });
  assert.equal(res.status, 404);
  // 自作品のIDパスに他作品の素材IDを差し込んでも取得できない
  const own = await C.post('/api/projects', { title: 'C の作品' });
  const res2 = await C.req('GET', `/api/projects/${own.project.id}/assets/${assetId}/file`, undefined, { raw: true });
  assert.equal(res2.status, 404);
  assert.equal((await anon.get(`/api/public/does-not-exist`)).status, 404);
});

test('分岐設定と検証、公開・公開停止・URL無効化', async () => {
  // 選択肢つきシーンとエンディング2つを作る
  const e1 = (await A.post(`/api/projects/${pid}/scenes`, { name: 'エンドA', nodeType: 'ending', data: { steps: [{ id: 'x', type: 'text', text: 'END A' }] } })).item;
  const e2 = (await A.post(`/api/projects/${pid}/scenes`, { name: 'エンドB', nodeType: 'ending' })).item;
  let v = await A.get(`/api/projects/${pid}/validate`);
  assert.ok(v.warnings.some((w) => w.message.includes('エンドA') && w.message.includes('到達できません')));
  const s = (await A.get(`/api/projects/${pid}/scenes/${sceneId}`)).item;
  let r = await A.put(`/api/projects/${pid}/scenes/${sceneId}`, {
    version: s.version,
    data: { ...s.data, choices: [{ id: 'c1', text: 'A へ', target: e1.id, effects: [{ var: 'affection', op: 'add', value: 1 }] }, { id: 'c2', text: 'B へ', target: e2.id, condition: { var: 'affection', op: '>=', value: 5 } }] },
  });
  assert.equal(r.status, 200);
  v = await A.get(`/api/projects/${pid}/validate`);
  assert.equal(v.warnings.filter((w) => w.level === 'error').length, 0, JSON.stringify(v.warnings));

  r = await A.post(`/api/projects/${pid}/publish`, { confirm: true });
  assert.equal(r.status, 200);
  assert.equal(r.visibility, 'public');
  const slug = r.slug;
  const pub = await anon.get(`/api/public/${slug}`);
  assert.equal(pub.status, 200);
  assert.ok(pub.game.scenes.length >= 3);
  assert.equal(pub.game.assets[assetId2], undefined, '未使用素材は公開に含まれない');
  assert.ok(!JSON.stringify(pub.game).includes('storage_key'));
  assert.ok(!JSON.stringify(pub.game).includes('Cも編集可能に'), '設定資料は公開データに含まれない');
  let res = await anon.req('GET', `/api/public/${slug}/assets/${assetId}`, undefined, { raw: true });
  assert.equal(res.status, 200);
  res = await anon.req('GET', `/api/public/${slug}/assets/${assetId2}`, undefined, { raw: true });
  assert.equal(res.status, 404);

  // 公開後の編集は再公開するまで反映されない
  const s2 = (await A.get(`/api/projects/${pid}/scenes/${sceneId}`)).item;
  await A.put(`/api/projects/${pid}/scenes/${sceneId}`, { version: s2.version, name: '公開後に変更' });
  assert.notEqual((await anon.get(`/api/public/${slug}`)).game.scenes.find((x) => x.id === sceneId).name, '公開後に変更');
  assert.equal((await A.get(`/api/projects/${pid}/publish`)).hasUnpublishedChanges, true);
  await A.post(`/api/projects/${pid}/publish`, { confirm: true });
  assert.equal((await anon.get(`/api/public/${slug}`)).game.scenes.find((x) => x.id === sceneId).name, '公開後に変更');

  // URL再発行で旧URLは無効
  r = await A.post(`/api/projects/${pid}/regenerate-url`);
  assert.notEqual(r.slug, slug);
  assert.equal((await anon.get(`/api/public/${slug}`)).status, 404);
  assert.equal((await anon.get(`/api/public/${r.slug}`)).status, 200);
  // 公開停止
  await A.post(`/api/projects/${pid}/unpublish`);
  assert.equal((await anon.get(`/api/public/${r.slug}`)).status, 404);
  res = await anon.req('GET', `/api/public/${r.slug}/assets/${assetId}`, undefined, { raw: true });
  assert.equal(res.status, 404);
  void startId;
});

test('素材の差し替えでIDが維持される', async () => {
  const r = await A.upload(`/api/projects/${pid}/assets/${assetId}/file`, {}, PNG, 'new.png', 'PUT');
  assert.equal(r.status, 200);
  assert.equal(r.item.id, assetId);
  assert.equal(r.item.originalName, 'new.png');
});

test('BGM生成（内蔵ジェネレーター）と素材登録', async () => {
  let r = await A.post(`/api/projects/${pid}/bgm/jobs`, { provider: 'builtin', genre: 'piano', mood: 'sad', tempo: 80, duration: 10 });
  assert.equal(r.job.status, 'done', JSON.stringify(r));
  const res = await A.req('GET', r.job.audioUrl, undefined, { raw: true });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  r = await A.post(`/api/projects/${pid}/bgm/jobs/${r.job.id}/save`, { name: '悲しいピアノ' });
  assert.equal(r.item.kind, 'bgm');
  assert.equal(r.item.meta.license.commercial, true);
  r = await A.post(`/api/projects/${pid}/bgm/jobs`, { provider: 'replicate', genre: 'piano' });
  assert.equal(r.status, 400, 'キー未設定時は外部サービスを使えない');
});

test('編集履歴と過去の版の復元、削除からの復元', async () => {
  const revs = await A.get(`/api/projects/${pid}/revisions?type=documents&id=${docId}`);
  assert.ok(revs.revisions.length >= 2);
  const first = revs.revisions[revs.revisions.length - 1];
  assert.equal(first.snapshot.body, '剣と魔法');
  let r = await A.post(`/api/projects/${pid}/revisions/${first.id}/restore`);
  assert.equal(r.item.body, '剣と魔法');
  await A.del(`/api/projects/${pid}/documents/${docId}`);
  const trash = await A.get(`/api/projects/${pid}/trash`);
  const t = trash.items.find((x) => x.id === docId);
  assert.ok(t);
  r = await A.post(`/api/projects/${pid}/revisions/${t.revisionId}/restore`);
  assert.equal(r.item.id, docId);
  const act = await A.get(`/api/projects/${pid}/activity`);
  assert.ok(act.items.some((x) => x.action.includes('復元')));
});

test('複製・エクスポート・インポート', async () => {
  let r = await A.post(`/api/projects/${pid}/duplicate`);
  assert.equal(r.status, 200);
  const dupId = r.project.id;
  const dupScenes = (await A.get(`/api/projects/${dupId}/scenes`)).items;
  const dupAssets = (await A.get(`/api/projects/${dupId}/assets`)).items;
  // シーン内の素材参照が複製先の素材IDに付け替えられている
  const withShow = dupScenes.find((s) => s.data.steps.some((x) => x.type === 'show'));
  const ref = withShow.data.steps.find((x) => x.type === 'show').assetId;
  assert.ok(dupAssets.some((a) => a.id === ref));
  assert.ok(!dupAssets.some((a) => a.id === assetId));

  const res = await A.req('GET', `/api/projects/${pid}/export`, undefined, { raw: true });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(new AdmZip(buf).getEntry('project.json'));
  r = await A.upload('/api/projects/import', {}, buf, 'backup.zip');
  assert.equal(r.status, 200, JSON.stringify(r));
  const imp = (await A.get(`/api/projects/${r.project.id}/assets`)).items;
  const f = await A.req('GET', `/api/projects/${r.project.id}/assets/${imp[0].id}/file`, undefined, { raw: true });
  assert.equal(f.status, 200);

  // 削除は確認タイトルが必要
  r = await A.del(`/api/projects/${dupId}`, { confirmTitle: '違う' });
  assert.equal(r.status, 400);
  r = await A.del(`/api/projects/${dupId}`, { confirmTitle: 'テスト作品 のコピー' });
  assert.equal(r.status, 200);
  // 元作品の素材ファイルは残っている（複製先とファイルを共有していたため）
  const f2 = await A.req('GET', `/api/projects/${pid}/assets/${assetId2}/file`, undefined, { raw: true });
  assert.equal(f2.status, 200);
});
