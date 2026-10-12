import { normalizeSceneData, evalCondition, applyEffect, initialVars, shortestPath } from '../../../shared/graph.js';

export const POSITIONS = { default: '素材の既定位置', left: '左', center: '中央', right: '右', custom: '数値で指定' };
export const EFFECTS = { shake: '画面の揺れ', flash: 'フラッシュ（白）', fade_black: '暗転（フェードアウト→イン）', fade_white: 'ホワイトアウト', };
export const TRANSITIONS = { fade: 'フェード', none: 'なし（即時）' };

export function newState(game, sceneId) {
  return {
    sceneId: sceneId ?? game.startSceneId,
    stepIndex: 0,
    vars: initialVars(game.settings?.variables),
    stage: { bg: null, sprites: {}, bgm: null },
    text: null,
    choices: null,
    ending: null,
    log: [],
    choiceHistory: [],
    visited: [],
  };
}

export function sceneById(game, id) {
  return game.scenes.find((s) => s.id === id) || null;
}

export function speakerOf(game, step) {
  if (step.characterId) {
    const c = game.characters.find((x) => x.id === step.characterId);
    if (c) return { name: step.speaker || c.name, color: c.color };
  }
  return { name: step.speaker || '', color: '' };
}

export function spriteProps(game, step) {
  const a = game.assets[step.assetId];
  const m = a?.meta || {};
  const presets = { left: 25, center: 50, right: 75 };
  let x = m.x ?? 50;
  if (presets[step.position] !== undefined) x = presets[step.position];
  if (step.position === 'custom' && step.x !== undefined && step.x !== '') x = Number(step.x);
  const y = step.y !== undefined && step.y !== '' ? Number(step.y) : m.y ?? 0;
  const scale = step.scale !== undefined && step.scale !== '' ? Number(step.scale) : m.scale ?? 90;
  return { x, y, scale };
}

/**
 * 1ステップを状態に適用する（テキスト以外）。sink があれば音声・演出の副作用を通知する
 * @returns 停止が必要なら {stop:'wait', ms}
 */
function applyStep(game, st, step, sink) {
  const stage = st.stage;
  switch (step.type) {
    case 'bg':
      stage.bg = step.assetId ? { assetId: step.assetId, transition: step.transition || 'fade', duration: Number(step.duration) || 600, key: step.id ?? Math.random() } : null;
      break;
    case 'show': {
      const key = step.characterId || step.assetId;
      if (!key) break;
      const prev = stage.sprites[key];
      stage.sprites = {
        ...stage.sprites,
        [key]: { assetId: step.assetId || prev?.assetId, characterId: step.characterId || null, ...spriteProps(game, step), transition: prev && !prev.leaving ? 'none' : step.transition || 'fade', key: prev && !prev.leaving ? prev.key : step.id ?? Math.random() },
      };
      break;
    }
    case 'hide': {
      const key = step.characterId || step.assetId;
      if (step.all) {
        const next = {};
        if (step.transition !== 'none') for (const [k, s] of Object.entries(stage.sprites)) next[k] = { ...s, leaving: true };
        stage.sprites = next;
      } else if (key && stage.sprites[key]) {
        const next = { ...stage.sprites };
        if (step.transition === 'none') delete next[key];
        else next[key] = { ...next[key], leaving: true };
        stage.sprites = next;
      }
      break;
    }
    case 'bgm':
      if (step.assetId) {
        stage.bgm = { assetId: step.assetId, volume: step.volume ?? 100, loop: step.loop !== false, fadeIn: Number(step.fadeIn) || 0 };
        sink?.bgm(stage.bgm);
      }
      break;
    case 'bgm_stop':
      stage.bgm = null;
      sink?.bgmStop(Number(step.fadeOut) || 0);
      break;
    case 'se':
      if (step.assetId) sink?.se({ assetId: step.assetId, volume: step.volume ?? 100 });
      break;
    case 'effect': {
      const ms = Number(step.duration) || (step.effect === 'shake' ? 500 : 800);
      sink?.effect(step.effect, ms);
      if (step.effect === 'fade_black' || step.effect === 'fade_white') return { stop: 'wait', ms };
      break;
    }
    case 'set':
      applyEffect({ var: step.var, op: step.op, value: step.value }, st.vars);
      break;
    case 'wait':
      return { stop: 'wait', ms: Math.min(10000, Number(step.duration) || 1000) };
    default:
  }
  return null;
}

function cleanupLeaving(st) {
  const sp = st.stage.sprites;
  if (Object.values(sp).some((s) => s.leaving)) {
    const next = {};
    for (const [k, s] of Object.entries(sp)) if (!s.leaving) next[k] = s;
    st.stage.sprites = next;
  }
}

/**
 * 次に表示すべきテキスト・選択肢・エンディングまで進める。
 * 状態はコピーして返す（元の状態は変更しない）
 * @returns {state, stop: 'text'|'choice'|'ending'|'wait'|'end'|'error', ms?, message?}
 */
export function advance(game, prev, sink, { skipCleanup = false } = {}) {
  const st = structuredClone(prev);
  st.text = null;
  st.choices = null;
  if (!skipCleanup) cleanupLeaving(st);
  let guard = 0;
  while (guard++ < 20000) {
    const scene = sceneById(game, st.sceneId);
    if (!scene) return { state: st, stop: 'error', message: 'シーンが見つかりません（削除された可能性があります）' };
    if (st.stepIndex === 0 && !st.visited.includes(scene.id)) st.visited.push(scene.id);
    const d = normalizeSceneData(scene.data);
    if (st.stepIndex < d.steps.length) {
      const step = d.steps[st.stepIndex];
      st.stepIndex++;
      if (step.type === 'text') {
        const sp = speakerOf(game, step);
        st.text = { speaker: sp.name, color: sp.color, text: step.text || '', at: `${scene.id}:${st.stepIndex - 1}` };
        st.log = [...st.log.slice(-199), { speaker: sp.name, text: step.text || '' }];
        return { state: st, stop: 'text' };
      }
      const r = applyStep(game, st, step, sink);
      if (r) return { state: st, ...r };
      continue;
    }
    // シーンの終わり
    if (scene.node_type === 'ending') {
      st.ending = { title: d.ending?.title || scene.name, kind: d.ending?.kind || 'normal', sceneId: scene.id };
      return { state: st, stop: 'ending' };
    }
    const visible = d.choices.filter((c) => c.target && evalCondition(c.condition, st.vars));
    if (visible.length) {
      st.choices = visible.map((c) => ({ id: c.id, text: c.text || '…', target: c.target, effects: c.effects || [] }));
      return { state: st, stop: 'choice' };
    }
    const br = d.branches.find((b) => b.target && b.condition?.var && evalCondition(b.condition, st.vars));
    const target = br?.target || d.next;
    if (!target) {
      st.ending = { title: 'おわり', kind: 'none', sceneId: scene.id };
      return { state: st, stop: 'end' };
    }
    st.sceneId = target;
    st.stepIndex = 0;
  }
  return { state: st, stop: 'error', message: '無限ループを検出しました（テキストのないシーン同士が循環しています）' };
}

export function choose(game, prev, choice) {
  const st = structuredClone(prev);
  for (const e of choice.effects || []) applyEffect(e, st.vars);
  const scene = sceneById(game, st.sceneId);
  st.choiceHistory = [...st.choiceHistory, { sceneId: st.sceneId, sceneName: scene?.name, choiceId: choice.id, text: choice.text }];
  st.log = [...st.log.slice(-199), { speaker: '', text: `▶ ${choice.text}`, choice: true }];
  st.choices = null;
  st.sceneId = choice.target;
  st.stepIndex = 0;
  return st;
}

/**
 * 指定シーン・行の直前の画面状態を計算する（エディタのプレビュー、途中からのテストプレイ用）。
 * 開始から最短経路上のシーンの演出を再生して背景・立ち絵・BGMを引き継ぐ。
 */
export function stateAt(game, sceneId, stepIndex) {
  const st = newState(game, sceneId);
  const path = game.startSceneId ? shortestPath(game.scenes, game.startSceneId, sceneId) : null;
  const run = (sid, upto) => {
    const s = sceneById(game, sid);
    if (!s) return;
    const d = normalizeSceneData(s.data);
    const n = Math.min(upto ?? d.steps.length, d.steps.length);
    for (let i = 0; i < n; i++) {
      const step = d.steps[i];
      if (step.type === 'text') {
        const sp = speakerOf(game, step);
        st.text = { speaker: sp.name, color: sp.color, text: step.text || '' };
      } else if (step.type !== 'wait' && step.type !== 'effect' && step.type !== 'se') {
        applyStep(game, st, step, null);
        cleanupLeaving(st);
      }
    }
  };
  if (path) for (const sid of path.slice(0, -1)) run(sid);
  run(sceneId, stepIndex);
  st.sceneId = sceneId;
  st.stepIndex = stepIndex;
  return st;
}

// ---- セーブデータ（このブラウザの localStorage に保存） ----
export const SAVE_SLOTS = 12;

export function saveStoreKey(mode, projectId) {
  return `ngs-save:${mode}:${projectId}`;
}

export function loadSaves(mode, projectId) {
  try { return JSON.parse(localStorage.getItem(saveStoreKey(mode, projectId)) || '{}'); } catch { return {}; }
}

export function writeSave(mode, projectId, slot, game, state) {
  const all = loadSaves(mode, projectId);
  const scene = sceneById(game, state.sceneId);
  // 表示中テキストの行から再開できるよう、1つ前のステップ位置を保存する
  const resumeIndex = state.text ? Math.max(0, state.stepIndex - 1) : state.stepIndex;
  all[slot] = {
    version: 1,
    projectId,
    sceneId: state.sceneId,
    stepIndex: resumeIndex,
    vars: state.vars,
    stage: state.stage,
    choiceHistory: state.choiceHistory,
    visited: state.visited,
    log: state.log.slice(-50),
    sceneName: scene?.name || '',
    preview: state.text?.text?.slice(0, 60) || (state.choices ? '（選択肢）' : ''),
    savedAt: Date.now(),
  };
  try {
    localStorage.setItem(saveStoreKey(mode, projectId), JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function deleteSave(mode, projectId, slot) {
  const all = loadSaves(mode, projectId);
  delete all[slot];
  try { localStorage.setItem(saveStoreKey(mode, projectId), JSON.stringify(all)); } catch {}
}

/** セーブデータから状態を復元。シーンが無くなっていればエラー */
export function restoreSave(game, save) {
  if (!sceneById(game, save.sceneId)) throw new Error('このセーブデータのシーンは現在のゲームに存在しません（作品が更新された可能性があります）');
  const st = newState(game, save.sceneId);
  Object.assign(st, {
    sceneId: save.sceneId,
    stepIndex: save.stepIndex,
    vars: { ...st.vars, ...save.vars },
    stage: { ...save.stage, sprites: { ...(save.stage?.sprites || {}) } },
    choiceHistory: save.choiceHistory || [],
    visited: save.visited || [],
    log: save.log || [],
  });
  return st;
}

export const DEFAULT_PREFS = { textSpeed: null, autoWait: null, bgmVolume: 70, seVolume: 80, skipUnread: false };

export function loadPrefs() {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('ngs-prefs') || '{}') }; } catch { return { ...DEFAULT_PREFS }; }
}
export function savePrefs(p) {
  try { localStorage.setItem('ngs-prefs', JSON.stringify(p)); } catch {}
}

export function readSetKey(mode, projectId) {
  return `ngs-read:${mode}:${projectId}`;
}
