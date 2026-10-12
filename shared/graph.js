// 分岐図とシナリオは同じシーンデータを参照する。接続線は常にシーンデータ（next / choices / branches）から導出する。

export const NODE_TYPES = {
  start: '開始',
  scene: 'シーン',
  choice: '選択肢',
  route: 'キャラクタールート',
  ending: 'エンディング',
};

export const STEP_TYPES = {
  text: 'セリフ・地の文',
  bg: '背景',
  show: '立ち絵表示',
  hide: '立ち絵非表示',
  bgm: 'BGM再生',
  bgm_stop: 'BGM停止',
  se: '効果音',
  effect: '画面演出',
  set: '変数操作',
  wait: '待機',
};

export const COND_OPS = ['==', '!=', '>', '>=', '<', '<='];
export const EFFECT_OPS = { set: '代入', add: '加算', sub: '減算' };

export function emptySceneData() {
  return { steps: [], next: null, choices: [], branches: [], ending: null, routeCharacterId: null, memo: '' };
}

export function normalizeSceneData(d) {
  const e = emptySceneData();
  const data = { ...e, ...(d && typeof d === 'object' ? d : {}) };
  data.steps = Array.isArray(data.steps) ? data.steps : [];
  data.choices = Array.isArray(data.choices) ? data.choices : [];
  data.branches = Array.isArray(data.branches) ? data.branches : [];
  return data;
}

/** シーンから出ていく接続の一覧 */
export function sceneEdges(scene) {
  const d = normalizeSceneData(scene.data);
  const edges = [];
  if (scene.node_type === 'ending') return edges;
  d.choices.forEach((c, i) => edges.push({ kind: 'choice', handle: `choice:${c.id}`, index: i, label: c.text || `選択肢${i + 1}`, target: c.target || null, item: c }));
  d.branches.forEach((b, i) => edges.push({ kind: 'branch', handle: `branch:${b.id}`, index: i, label: condLabel(b.condition), target: b.target || null, item: b }));
  edges.push({ kind: 'next', handle: 'next', label: d.choices.length ? '（選択肢が全て非表示の時）' : '次へ', target: d.next || null });
  return edges;
}

export function condLabel(c) {
  if (!c || !c.var) return '条件なし';
  return `${c.var} ${c.op || '=='} ${c.value ?? ''}`;
}

export function evalCondition(c, vars) {
  if (!c || !c.var) return true;
  const a = vars[c.var] ?? 0;
  let b = c.value;
  if (typeof a === 'boolean') b = b === true || b === 'true' || b === 1 || b === '1';
  else b = Number(b);
  switch (c.op || '==') {
    case '==': return a == b;
    case '!=': return a != b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    default: return false;
  }
}

export function applyEffect(e, vars) {
  if (!e || !e.var) return;
  const cur = vars[e.var] ?? 0;
  if (typeof cur === 'boolean' || e.value === true || e.value === false || e.value === 'true' || e.value === 'false') {
    if ((e.op || 'set') === 'set') vars[e.var] = e.value === true || e.value === 'true';
    return;
  }
  const v = Number(e.value) || 0;
  if (e.op === 'add') vars[e.var] = Number(cur) + v;
  else if (e.op === 'sub') vars[e.var] = Number(cur) - v;
  else vars[e.var] = v;
}

export function initialVars(variables = []) {
  const vars = {};
  for (const v of variables) {
    if (!v?.name) continue;
    vars[v.name] = v.type === 'flag' ? Boolean(v.initial === true || v.initial === 'true') : Number(v.initial) || 0;
  }
  return vars;
}

/**
 * シナリオ構造を検査して警告一覧を返す。
 * @param scenes [{id, name, node_type, data}]
 */
export function analyzeGraph(scenes, variables = []) {
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const warnings = [];
  const varNames = new Set(variables.map((v) => v.name));
  const starts = scenes.filter((s) => s.node_type === 'start');
  const w = (level, sceneId, message) => warnings.push({ level, sceneId, message });

  if (starts.length === 0) w('error', null, '開始ノードがありません');
  if (starts.length > 1) w('warn', null, '開始ノードが複数あります（最初の1つだけが使われます）');

  for (const s of scenes) {
    const d = normalizeSceneData(s.data);
    const edges = sceneEdges(s);
    for (const e of edges) {
      if (e.target && !byId.has(e.target)) w('error', s.id, `「${s.name}」の遷移先（${e.label}）が存在しないシーンを指しています`);
    }
    d.choices.forEach((c, i) => {
      if (!c.target) w('error', s.id, `「${s.name}」の選択肢${i + 1}「${c.text || '(無題)'}」に遷移先がありません`);
      if (!String(c.text || '').trim()) w('warn', s.id, `「${s.name}」の選択肢${i + 1}の表示文章が空です`);
      if (c.condition?.var && !varNames.has(c.condition.var)) w('warn', s.id, `「${s.name}」の選択肢${i + 1}の条件で未定義の変数「${c.condition.var}」を使っています`);
      for (const ef of c.effects || []) if (ef.var && !varNames.has(ef.var)) w('warn', s.id, `「${s.name}」の選択肢${i + 1}で未定義の変数「${ef.var}」を変更しています`);
    });
    d.branches.forEach((b, i) => {
      if (!b.target) w('error', s.id, `「${s.name}」の条件分岐${i + 1}に遷移先がありません`);
      if (!b.condition?.var) w('warn', s.id, `「${s.name}」の条件分岐${i + 1}に条件が設定されていません`);
      else if (!varNames.has(b.condition.var)) w('warn', s.id, `「${s.name}」の条件分岐${i + 1}で未定義の変数「${b.condition.var}」を使っています`);
    });
    if (s.node_type === 'start' && !d.next) w('error', s.id, '開始ノードが最初のシーンに接続されていません');
    if (s.node_type !== 'ending' && s.node_type !== 'start' && !edges.some((e) => e.target)) {
      w('warn', s.id, `「${s.name}」から先へ進む遷移がありません（行き止まり）。エンディングにするか、次のシーンを設定してください`);
    }
    if (s.node_type === 'choice' && d.choices.length === 0) w('warn', s.id, `選択肢ノード「${s.name}」に選択肢がありません`);
    for (const st of d.steps) {
      if (st.type === 'set' && st.var && !varNames.has(st.var)) w('warn', s.id, `「${s.name}」で未定義の変数「${st.var}」を操作しています`);
    }
  }

  const reachable = reachableFrom(scenes, starts[0]?.id);
  for (const s of scenes) {
    if (s.node_type === 'start' || reachable.has(s.id)) continue;
    if (s.node_type === 'ending') w('error', s.id, `エンディング「${s.name}」は開始から到達できません`);
    else w('warn', s.id, `「${s.name}」は開始から到達できません（接続されていないシーン）`);
  }
  const endings = scenes.filter((s) => s.node_type === 'ending');
  if (scenes.length > 1 && endings.length === 0) w('warn', null, 'エンディングノードがありません');
  return { warnings, reachable, endings };
}

export function reachableFrom(scenes, startId) {
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const seen = new Set();
  const stack = startId ? [startId] : [];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    for (const e of sceneEdges(byId.get(id))) if (e.target) stack.push(e.target);
  }
  return seen;
}

/** 開始から targetId までの最短経路（シーンIDの配列）。到達不能なら null */
export function shortestPath(scenes, startId, targetId) {
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const prev = new Map([[startId, null]]);
  const q = [startId];
  while (q.length) {
    const id = q.shift();
    if (id === targetId) break;
    const s = byId.get(id);
    if (!s) continue;
    for (const e of sceneEdges(s)) {
      if (e.target && !prev.has(e.target)) {
        prev.set(e.target, id);
        q.push(e.target);
      }
    }
  }
  if (!prev.has(targetId)) return null;
  const path = [];
  for (let c = targetId; c; c = prev.get(c)) path.unshift(c);
  return path;
}

/** シーンデータ内で参照している素材ID */
export function sceneAssetIds(data) {
  const d = normalizeSceneData(data);
  const ids = new Set();
  for (const st of d.steps) if (st.assetId) ids.add(st.assetId);
  return ids;
}
