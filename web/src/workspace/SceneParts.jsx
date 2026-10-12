import { uid } from '../api.js';
import { COND_OPS, EFFECT_OPS, NODE_TYPES } from '../../../shared/graph.js';

export const NODE_ICON = { start: '🚩', scene: '🎬', choice: '🔀', route: '🌸', ending: '🏁' };

export function SceneSelect({ value, onChange, scenes, excludeId, disabled, placeholder = '（遷移先なし）' }) {
  const missing = value && !scenes.some((s) => s.id === value);
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled} className={!value || missing ? 'select-warn' : ''}>
      <option value="">{placeholder}</option>
      {missing && <option value={value}>⚠ 削除されたシーン</option>}
      {scenes.filter((s) => s.id !== excludeId && s.node_type !== 'start').map((s) => (
        <option key={s.id} value={s.id}>{NODE_ICON[s.node_type]} {s.name}</option>
      ))}
    </select>
  );
}

export function ConditionEditor({ value, onChange, variables, disabled, emptyLabel = '条件なし（常に表示）' }) {
  const c = value || {};
  const v = variables.find((x) => x.name === c.var);
  return (
    <span className="cond">
      <select value={c.var || ''} onChange={(e) => onChange(e.target.value ? { var: e.target.value, op: c.op || '>=', value: c.value ?? (variables.find((x) => x.name === e.target.value)?.type === 'flag' ? true : 0) } : null)} disabled={disabled}>
        <option value="">{emptyLabel}</option>
        {variables.map((x) => <option key={x.name} value={x.name}>{x.label || x.name}</option>)}
        {c.var && !v && <option value={c.var}>⚠ {c.var}（未定義）</option>}
      </select>
      {c.var && (
        v?.type === 'flag' ? (
          <select value={String(c.value === true || c.value === 'true')} onChange={(e) => onChange({ ...c, op: '==', value: e.target.value === 'true' })} disabled={disabled}>
            <option value="true">がON</option>
            <option value="false">がOFF</option>
          </select>
        ) : (
          <>
            <select value={c.op || '>='} onChange={(e) => onChange({ ...c, op: e.target.value })} disabled={disabled}>
              {COND_OPS.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <input type="number" className="input-num" value={c.value ?? 0} onChange={(e) => onChange({ ...c, value: Number(e.target.value) })} disabled={disabled} />
          </>
        )
      )}
    </span>
  );
}

export function EffectsEditor({ value = [], onChange, variables, disabled }) {
  const set = (i, e) => onChange(value.map((x, j) => (j === i ? e : x)));
  return (
    <div className="effects">
      {value.map((e, i) => {
        const v = variables.find((x) => x.name === e.var);
        return (
          <div key={i} className="effect-row">
            <select value={e.var || ''} onChange={(ev) => set(i, { ...e, var: ev.target.value })} disabled={disabled}>
              <option value="">変数を選択</option>
              {variables.map((x) => <option key={x.name} value={x.name}>{x.label || x.name}</option>)}
            </select>
            {v?.type === 'flag' ? (
              <select value={String(e.value === true || e.value === 'true')} onChange={(ev) => set(i, { ...e, op: 'set', value: ev.target.value === 'true' })} disabled={disabled}>
                <option value="true">をONにする</option>
                <option value="false">をOFFにする</option>
              </select>
            ) : (
              <>
                <select value={e.op || 'add'} onChange={(ev) => set(i, { ...e, op: ev.target.value })} disabled={disabled}>
                  {Object.entries(EFFECT_OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <input type="number" className="input-num" value={e.value ?? 0} onChange={(ev) => set(i, { ...e, value: Number(ev.target.value) })} disabled={disabled} />
              </>
            )}
            {!disabled && <button type="button" className="icon-btn icon-btn-sm" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="削除">✕</button>}
          </div>
        );
      })}
      {!disabled && <button type="button" className="btn btn-xs" onClick={() => onChange([...value, { var: variables[0]?.name || '', op: 'add', value: 1 }])} disabled={!variables.length}>＋ パラメータ変化</button>}
      {!variables.length && <span className="muted small">変数は「作品設定」で追加できます</span>}
    </div>
  );
}

export function ChoicesEditor({ choices, onChange, scenes, sceneId, variables, disabled }) {
  const set = (i, c) => onChange(choices.map((x, j) => (j === i ? c : x)));
  const move = (i, d) => {
    const n = [...choices];
    const j = i + d;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j], n[i]];
    onChange(n);
  };
  return (
    <div className="choices">
      {choices.map((c, i) => (
        <div key={c.id} className="choice-card">
          <div className="row">
            <span className="choice-no">{i + 1}</span>
            <input className="grow" value={c.text} onChange={(e) => set(i, { ...c, text: e.target.value })} placeholder="プレイヤーに表示する文章" disabled={disabled} />
            {!disabled && (
              <>
                <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(i, -1)} aria-label="上へ">↑</button>
                <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(i, 1)} aria-label="下へ">↓</button>
                <button type="button" className="icon-btn icon-btn-sm" onClick={() => onChange(choices.filter((_, j) => j !== i))} aria-label="削除">✕</button>
              </>
            )}
          </div>
          <div className="choice-sub"><span className="lbl">遷移先</span><SceneSelect value={c.target} onChange={(t) => set(i, { ...c, target: t })} scenes={scenes} excludeId={null} disabled={disabled} /></div>
          <div className="choice-sub"><span className="lbl">表示条件</span><ConditionEditor value={c.condition} onChange={(cond) => set(i, { ...c, condition: cond })} variables={variables} disabled={disabled} /></div>
          <div className="choice-sub"><span className="lbl">選んだ時</span><EffectsEditor value={c.effects} onChange={(ef) => set(i, { ...c, effects: ef })} variables={variables} disabled={disabled} /></div>
        </div>
      ))}
      {!disabled && <button type="button" className="btn btn-sm" onClick={() => onChange([...choices, { id: uid(), text: '', target: null, condition: null, effects: [] }])}>＋ 選択肢を追加</button>}
      {void sceneId}
    </div>
  );
}

export function BranchesEditor({ branches, onChange, scenes, variables, disabled }) {
  const set = (i, b) => onChange(branches.map((x, j) => (j === i ? b : x)));
  return (
    <div className="choices">
      {branches.map((b, i) => (
        <div key={b.id} className="choice-card">
          <div className="row">
            <span className="choice-no">{i + 1}</span>
            <span className="lbl">もし</span>
            <ConditionEditor value={b.condition} onChange={(cond) => set(i, { ...b, condition: cond })} variables={variables} disabled={disabled} emptyLabel="条件を選択" />
            <span className="lbl">なら</span>
            <SceneSelect value={b.target} onChange={(t) => set(i, { ...b, target: t })} scenes={scenes} disabled={disabled} />
            {!disabled && <button type="button" className="icon-btn icon-btn-sm" onClick={() => onChange(branches.filter((_, j) => j !== i))} aria-label="削除">✕</button>}
          </div>
        </div>
      ))}
      {!disabled && <button type="button" className="btn btn-sm" onClick={() => onChange([...branches, { id: uid(), condition: variables[0] ? { var: variables[0].name, op: '>=', value: 1 } : null, target: null }])}>＋ 条件分岐を追加</button>}
    </div>
  );
}

export function NodeTypeSelect({ value, onChange, disabled }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled || value === 'start'}>
      {Object.entries(NODE_TYPES).filter(([k]) => k !== 'start' || value === 'start').map(([k, l]) => <option key={k} value={k}>{NODE_ICON[k]} {l}</option>)}
    </select>
  );
}

export const ENDING_KINDS = { normal: 'ノーマル', good: 'グッド', bad: 'バッド', true: 'トゥルー' };

/** シーンの終わり（次へ・選択肢・条件分岐・エンディング）の設定 */
export function SceneEndEditor({ sceneId, nodeType, data, setData, scenes, variables, characters, disabled }) {
  if (nodeType === 'ending') {
    return (
      <div className="end-box">
        <div className="row wrap">
          <label className="row">エンディング名 <input value={data.ending?.title || ''} onChange={(e) => setData({ ending: { ...data.ending, title: e.target.value } })} placeholder="例: 約束の桜" disabled={disabled} /></label>
          <label className="row">種類
            <select value={data.ending?.kind || 'normal'} onChange={(e) => setData({ ending: { ...data.ending, kind: e.target.value } })} disabled={disabled}>
              {Object.entries(ENDING_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </div>
        <p className="muted small">このシーンの最後まで進むとエンディング画面が表示されます。</p>
      </div>
    );
  }
  return (
    <div className="end-box">
      {nodeType === 'route' && (
        <label className="row">対象キャラクター
          <select value={data.routeCharacterId || ''} onChange={(e) => setData({ routeCharacterId: e.target.value || null })} disabled={disabled}>
            <option value="">（未設定）</option>
            {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      {nodeType !== 'start' && (
        <>
          <h4>選択肢 <span className="muted small">— 最後に選択肢を表示して分岐します</span></h4>
          <ChoicesEditor choices={data.choices} onChange={(choices) => setData({ choices })} scenes={scenes} sceneId={sceneId} variables={variables} disabled={disabled} />
          <h4>条件分岐 <span className="muted small">— 好感度やフラグで自動的に分岐します（上から順に判定）</span></h4>
          <BranchesEditor branches={data.branches} onChange={(branches) => setData({ branches })} scenes={scenes} variables={variables} disabled={disabled} />
        </>
      )}
      <h4>{nodeType === 'start' ? '最初のシーン' : data.choices.length ? '次のシーン（選択肢がすべて非表示の場合）' : data.branches.length ? '次のシーン（どの条件にも当てはまらない場合）' : '次のシーン'}</h4>
      <SceneSelect value={data.next} onChange={(next) => setData({ next })} scenes={scenes} excludeId={sceneId} disabled={disabled} />
    </div>
  );
}
