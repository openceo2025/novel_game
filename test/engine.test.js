// ゲームエンジン（分岐・条件・パラメータ変化・セーブ復元）の単体テスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newState, advance, choose, stateAt, restoreSave } from '../web/src/game/engine.js';
import { analyzeGraph, shortestPath } from '../shared/graph.js';

const t = (id, text, extra = {}) => ({ id, type: 'text', text, ...extra });
const game = {
  project: { id: 'p1' },
  settings: { variables: [{ name: 'love', type: 'number', initial: 0 }, { name: 'met', type: 'flag', initial: false }] },
  startSceneId: 'start',
  characters: [{ id: 'c1', name: 'さくら', color: '#f0a' }],
  assets: { bg1: { id: 'bg1', meta: {} }, sp1: { id: 'sp1', meta: { x: 40, y: 0, scale: 80 } }, bgm1: { id: 'bgm1', meta: {} } },
  scenes: [
    { id: 'start', name: '開始', node_type: 'start', data: { steps: [], next: 's1', choices: [], branches: [] } },
    { id: 's1', name: '出会い', node_type: 'scene', data: {
      steps: [{ id: 'a', type: 'bg', assetId: 'bg1' }, { id: 'b', type: 'show', characterId: 'c1', assetId: 'sp1' }, { id: 'c', type: 'bgm', assetId: 'bgm1' }, t('d', 'こんにちは', { characterId: 'c1' }), { id: 'e', type: 'set', var: 'met', op: 'set', value: true }],
      next: null,
      choices: [
        { id: 'ch1', text: '優しくする', target: 's2', effects: [{ var: 'love', op: 'add', value: 5 }] },
        { id: 'ch2', text: '冷たくする', target: 's2', effects: [{ var: 'love', op: 'sub', value: 1 }] },
        { id: 'ch3', text: '（隠し）', target: 'end_true', condition: { var: 'love', op: '>=', value: 100 } },
      ],
      branches: [],
    } },
    { id: 's2', name: '分岐判定', node_type: 'scene', data: {
      steps: [t('f', '……')], next: 'end_bad', choices: [],
      branches: [{ id: 'b1', condition: { var: 'love', op: '>=', value: 5 }, target: 'end_good' }],
    } },
    { id: 'end_good', name: 'G', node_type: 'ending', data: { steps: [t('g', 'ハッピー')], ending: { title: '幸せな結末', kind: 'good' }, choices: [], branches: [] } },
    { id: 'end_bad', name: 'B', node_type: 'ending', data: { steps: [], ending: { title: '別れ', kind: 'bad' }, choices: [], branches: [] } },
    { id: 'end_true', name: 'T', node_type: 'ending', data: { steps: [], ending: { title: '真実', kind: 'true' }, choices: [], branches: [] } },
  ],
};

function playTo(stop, from) {
  let r = advance(game, from);
  while (r.stop === 'text' && r.stop !== stop) r = advance(game, r.state);
  return r;
}

test('開始から最初のセリフまで進み、背景・立ち絵・BGMが反映される', () => {
  const events = [];
  const r = advance(game, newState(game), { bgm: (b) => events.push(['bgm', b.assetId]), bgmStop() {}, se() {}, effect() {} });
  assert.equal(r.stop, 'text');
  assert.equal(r.state.text.speaker, 'さくら');
  assert.equal(r.state.stage.bg.assetId, 'bg1');
  assert.deepEqual(r.state.stage.sprites.c1 && [r.state.stage.sprites.c1.x, r.state.stage.sprites.c1.scale], [40, 80]);
  assert.deepEqual(events, [['bgm', 'bgm1']]);
});

test('条件付き選択肢は条件を満たさないと表示されない', () => {
  const r = playTo('choice', newState(game));
  assert.equal(r.stop, 'choice');
  assert.deepEqual(r.state.choices.map((c) => c.id), ['ch1', 'ch2']);
  assert.equal(r.state.vars.met, true, '変数操作ステップが適用される');
});

test('選択肢のパラメータ変化と条件分岐で正しいエンディングへ遷移する', () => {
  const atChoice = playTo('choice', newState(game)).state;
  const good = playTo('ending', choose(game, atChoice, atChoice.choices[0]));
  assert.equal(good.state.vars.love, 5);
  assert.equal(good.stop, 'ending');
  assert.equal(good.state.ending.title, '幸せな結末');
  const bad = playTo('ending', choose(game, atChoice, atChoice.choices[1]));
  assert.equal(bad.state.ending.title, '別れ');
  assert.equal(bad.state.choiceHistory[0].text, '冷たくする');
});

test('セーブデータから復元すると同じ位置・変数・画面から再開できる', () => {
  const atChoice = playTo('choice', newState(game)).state;
  const after = choose(game, atChoice, atChoice.choices[0]);
  const r = advance(game, after); // s2 の「……」表示中
  const save = { sceneId: r.state.sceneId, stepIndex: r.state.stepIndex - 1, vars: r.state.vars, stage: r.state.stage, choiceHistory: r.state.choiceHistory, log: [] };
  const restored = advance(game, restoreSave(game, save), { skipCleanup: true });
  assert.equal(restored.state.text.text, '……');
  assert.equal(restored.state.vars.love, 5);
  assert.equal(restored.state.stage.bg.assetId, 'bg1');
  assert.throws(() => restoreSave(game, { ...save, sceneId: 'deleted' }));
});

test('途中の行の画面状態を計算できる（エディタのプレビュー用）', () => {
  const st = stateAt(game, 's2', 0);
  assert.equal(st.stage.bg.assetId, 'bg1', '前のシーンの背景を引き継ぐ');
  assert.ok(st.stage.sprites.c1);
});

test('分岐構造の検査', () => {
  const { warnings } = analyzeGraph(game.scenes, game.settings.variables);
  assert.equal(warnings.length, 0, JSON.stringify(warnings));
  const broken = game.scenes.map((s) => (s.id === 's2' ? { ...s, data: { ...s.data, next: null, branches: [] } } : s));
  const w2 = analyzeGraph(broken, game.settings.variables).warnings.map((w) => w.message).join('\n');
  assert.match(w2, /行き止まり/);
  assert.match(w2, /「B」は開始から到達できません/);
  assert.deepEqual(shortestPath(game.scenes, 'start', 'end_good'), ['start', 's1', 's2', 'end_good']);
});
