import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, uid, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { useEntityEditor } from '../useEntityEditor.js';
import { EditorShell } from './EditorShell.jsx';
import { AutoTextarea, Modal, useToast } from '../ui/ui.jsx';
import { AssetPicker, RevisionsButton } from './common.jsx';
import { SceneEndEditor, NodeTypeSelect, NODE_ICON } from './SceneParts.jsx';
import { usePreviewGame, toEngineScene } from './previewGame.js';
import { StageView } from '../game/Stage.jsx';
import { stateAt, POSITIONS, EFFECTS, TRANSITIONS } from '../game/engine.js';
import { STEP_TYPES, analyzeGraph, EFFECT_OPS } from '../../../shared/graph.js';

const pick = (it) => ({ name: it.name, nodeType: it.nodeType, data: it.data });

function stepSummary(st, chars, assets) {
  const cn = (id) => chars.find((c) => c.id === id)?.name || '?';
  const an = (id) => assets.find((a) => a.id === id)?.name || (id ? '⚠削除済み' : '未選択');
  switch (st.type) {
    case 'text': return `${st.characterId ? cn(st.characterId) : st.speaker || '（地の文）'}「${st.text || ''}」`;
    case 'bg': return `背景: ${an(st.assetId)}`;
    case 'show': return `立ち絵: ${st.characterId ? cn(st.characterId) : ''} ${an(st.assetId)} (${POSITIONS[st.position || 'default']})`;
    case 'hide': return `立ち絵非表示: ${st.all ? '全員' : cn(st.characterId)}`;
    case 'bgm': return `BGM: ${an(st.assetId)}`;
    case 'bgm_stop': return 'BGM停止';
    case 'se': return `効果音: ${an(st.assetId)}`;
    case 'effect': return `演出: ${EFFECTS[st.effect] || ''}`;
    case 'set': return `変数: ${st.var} ${EFFECT_OPS[st.op] || ''} ${st.value}`;
    case 'wait': return `待機 ${st.duration || 1000}ms`;
    default: return st.type;
  }
}
const toText = (d) => [`シーン名: ${d.name}`, `種類: ${d.nodeType}`, ...(d.data.steps || []).map((s, i) => `${i + 1}. [${STEP_TYPES[s.type]}] ${s.type === 'text' ? `${s.speaker || s.characterId || ''}「${s.text}」` : JSON.stringify({ ...s, id: undefined })}`),
  `選択肢: ${(d.data.choices || []).map((c) => c.text).join(' / ')}`, `次: ${d.data.next || ''}`].join('\n');

export default function SceneEditor() {
  const { id } = useParams();
  return <SceneEditorInner key={id} id={id} />;
}

function newStep(type, prev) {
  const base = { id: uid(), type };
  if (type === 'text') return { ...base, characterId: prev?.type === 'text' ? prev.characterId : null, speaker: '', text: '' };
  if (type === 'bg') return { ...base, assetId: null, transition: 'fade', duration: 600 };
  if (type === 'show') return { ...base, characterId: null, assetId: null, position: 'default', transition: 'fade' };
  if (type === 'hide') return { ...base, characterId: null, transition: 'fade' };
  if (type === 'bgm') return { ...base, assetId: null, volume: 100, loop: true, fadeIn: 1000 };
  if (type === 'bgm_stop') return { ...base, fadeOut: 1000 };
  if (type === 'se') return { ...base, assetId: null, volume: 100 };
  if (type === 'effect') return { ...base, effect: 'shake', duration: 500 };
  if (type === 'set') return { ...base, var: '', op: 'add', value: 1 };
  if (type === 'wait') return { ...base, duration: 1000 };
  return base;
}

function SceneEditorInner({ id }) {
  const { pid, canEdit, characters, assets, project, tree, reloadTree, openPreview, setMobilePane } = useProject();
  const toast = useToast();
  const nav = useNavigate();
  const [others, setOthers] = useState([]);
  const [sel, setSel] = useState(null);
  const [bulk, setBulk] = useState(false);
  const [dragIdx, setDragIdx] = useState(null);
  const ed = useEntityEditor({
    pid, type: 'scenes', id, pick, readOnly: !canEdit,
    onSaved: (it) => { const t = tree.scenes.find((s) => s.id === id); if (t?.name !== it.name || t?.node_type !== it.nodeType) reloadTree(); },
  });
  useEffect(() => {
    api.get(`/projects/${pid}/scenes`).then((r) => setOthers(r.items.filter((s) => s.id !== id)), (e) => toast.error(e));
  }, [pid, id, toast]);

  const d = ed.draft;
  const scenes = useMemo(() => {
    const list = others.map(toEngineScene);
    if (d) list.push({ id, name: d.name, node_type: d.nodeType, data: d.data });
    return list;
  }, [others, d, id]);
  const game = usePreviewGame(scenes);
  const variables = project.settings.variables || [];
  const warnings = useMemo(() => (d ? analyzeGraph(scenes, variables).warnings.filter((w) => w.sceneId === id) : []), [scenes, variables, id, d]);

  if (!d) return <EditorShell ed={ed} toText={toText} />;
  const steps = d.data.steps;
  const setData = (patch) => ed.setDraft((x) => ({ ...x, data: { ...x.data, ...patch } }));
  const setSteps = (fn) => ed.setDraft((x) => ({ ...x, data: { ...x.data, steps: fn(x.data.steps) } }));
  const setStep = (i, st) => setSteps((s) => s.map((x, j) => (j === i ? st : x)));
  const insert = (type, at) => {
    const idx = at ?? steps.length;
    setSteps((s) => [...s.slice(0, idx), newStep(type, s[idx - 1]), ...s.slice(idx)]);
    setSel(idx);
  };
  const move = (from, to) => {
    if (to < 0 || to >= steps.length || from === to) return;
    setSteps((s) => { const n = [...s]; const [x] = n.splice(from, 1); n.splice(to, 0, x); return n; });
    setSel(to);
  };
  const previewIdx = sel ?? steps.length - 1;
  const stageState = stateAt(game, id, Math.max(0, previewIdx + 1));
  const selStep = steps[previewIdx];
  if (selStep?.type !== 'text') {
    // 選択行がテキスト以外なら、直前のテキストを表示
    const prevText = [...steps.slice(0, previewIdx + 1)].reverse().find((s) => s.type === 'text');
    if (!prevText) stageState.text = null;
  }

  return (
    <EditorShell ed={ed} toText={toText}>
      <div className="editor-grid">
        <section className="editor-main">
          <div className="scene-head">
            <span className="scene-icon">{NODE_ICON[d.nodeType]}</span>
            <input className="title-input" value={d.name} onChange={(e) => ed.setDraft({ name: e.target.value })} readOnly={!canEdit} aria-label="シーン名" />
            <NodeTypeSelect value={d.nodeType} onChange={(v) => ed.setDraft({ nodeType: v })} disabled={!canEdit} />
          </div>
          {d.nodeType !== 'start' && (
            <>
              <div className="steps">
                {steps.length === 0 && (
                  <div className="empty small">
                    <div className="empty-title">このシーンはまだ空です</div>
                    <div className="empty-text">下のボタンから「背景」「立ち絵表示」「セリフ・地の文」などを追加していきます。まとまった文章は「一括入力」で貼り付けると便利です。</div>
                  </div>
                )}
                {steps.map((st, i) => (
                  <div key={st.id}
                    className={`step step-${st.type} ${previewIdx === i ? 'selected' : ''} ${dragIdx === i ? 'dragging' : ''}`}
                    onClick={() => setSel(i)}
                    onDragOver={(e) => { if (dragIdx !== null) e.preventDefault(); }}
                    onDrop={(e) => { e.preventDefault(); if (dragIdx !== null) move(dragIdx, i); setDragIdx(null); }}>
                    <div className="step-side">
                      {canEdit && <span className="drag-handle" draggable onDragStart={() => setDragIdx(i)} onDragEnd={() => setDragIdx(null)} title="ドラッグで並び替え">⠿</span>}
                      <span className="step-no">{i + 1}</span>
                    </div>
                    <div className="step-body">
                      <div className="step-type">{STEP_TYPES[st.type]}</div>
                      <StepFields st={st} onChange={(x) => setStep(i, x)} disabled={!canEdit} characters={characters} variables={variables} assets={assets} />
                    </div>
                    {canEdit && (
                      <div className="step-actions">
                        {st.type === 'text' && <button className={`icon-btn icon-btn-sm ${st.fav ? 'fav-on' : ''}`} title="お気に入りのセリフに登録" onClick={(e) => { e.stopPropagation(); setStep(i, { ...st, fav: !st.fav }); }}>{st.fav ? '★' : '☆'}</button>}
                        <button className="icon-btn icon-btn-sm" title="上へ" onClick={(e) => { e.stopPropagation(); move(i, i - 1); }}>↑</button>
                        <button className="icon-btn icon-btn-sm" title="下へ" onClick={(e) => { e.stopPropagation(); move(i, i + 1); }}>↓</button>
                        <button className="icon-btn icon-btn-sm" title="複製" onClick={(e) => { e.stopPropagation(); setSteps((s) => [...s.slice(0, i + 1), { ...structuredClone(st), id: uid() }, ...s.slice(i + 1)]); }}>⧉</button>
                        <button className="icon-btn icon-btn-sm" title="この下にセリフを追加" onClick={(e) => { e.stopPropagation(); insert('text', i + 1); }}>＋</button>
                        <button className="icon-btn icon-btn-sm danger" title="削除" onClick={(e) => { e.stopPropagation(); setSteps((s) => s.filter((_, j) => j !== i)); setSel(null); }}>✕</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {canEdit && (
                <div className="add-steps">
                  <span className="muted small">追加:</span>
                  {Object.entries(STEP_TYPES).map(([k, l]) => <button key={k} className={`btn btn-xs ${k === 'text' ? 'btn-primary' : ''}`} onClick={() => insert(k, sel !== null ? sel + 1 : undefined)}>{l}</button>)}
                  <button className="btn btn-xs" onClick={() => setBulk(true)}>📝 一括入力</button>
                </div>
              )}
            </>
          )}
          <h3 className="section-title">{d.nodeType === 'ending' ? 'エンディング設定' : d.nodeType === 'start' ? '開始ノード' : 'シーンの終わり（分岐・遷移）'}</h3>
          {d.nodeType === 'start' && <p className="muted small">ゲーム開始時に最初に再生するシーンを選びます。</p>}
          <SceneEndEditor sceneId={id} nodeType={d.nodeType} data={d.data} setData={setData} scenes={scenes} variables={variables} characters={characters} disabled={!canEdit} />
          <h3 className="section-title">シーンのメモ（ゲームには表示されません）</h3>
          <AutoTextarea value={d.data.memo || ''} onChange={(v) => setData({ memo: v })} readOnly={!canEdit} minRows={2} placeholder="演出の意図、TODO など" />
        </section>
        <aside className="editor-detail">
          <h3>画面プレビュー</h3>
          <div className="stage-preview-box">
            <StageView game={game} stage={stageState.stage}>
              {stageState.text && (
                <div className="pl-msg pl-msg-mini">
                  {stageState.text.speaker && <div className="pl-name" style={stageState.text.color ? { color: stageState.text.color, borderColor: stageState.text.color } : undefined}>{stageState.text.speaker}</div>}
                  <div className="pl-text">{stageState.text.text}</div>
                </div>
              )}
            </StageView>
          </div>
          <p className="muted small">{steps.length ? `${previewIdx + 1}行目の時点の表示（行をクリックで切り替え）。前のシーンの背景・立ち絵も引き継いで表示します。` : ''}</p>
          <div className="row wrap">
            <button className="btn btn-primary btn-sm" onClick={async () => { await ed.saveNow(); openPreview({ sceneId: id, stepIndex: 0 }); }}>▶ このシーンからプレイ</button>
            {sel !== null && <button className="btn btn-sm" onClick={async () => { await ed.saveNow(); openPreview({ sceneId: id, stepIndex: sel }); }}>▶ この行から</button>}
            <button className="btn btn-sm" onClick={() => nav(`/p/${pid}/graph?focus=${id}`)}>🔀 分岐図で表示</button>
          </div>
          {warnings.length > 0 && (
            <div className="warn-list">
              <h4>⚠ このシーンの警告</h4>
              {warnings.map((w, i) => <div key={i} className={`warn warn-${w.level}`}>{w.message}</div>)}
            </div>
          )}
          <dl className="meta">
            <dt>ステップ数</dt><dd>{steps.length}（セリフ {steps.filter((s) => s.type === 'text').length}）</dd>
            <dt>最終更新</dt><dd>{fmtDate(ed.item?.updatedAt)}<br />{ed.item?.updatedByName}</dd>
          </dl>
          <RevisionsButton type="scenes" id={id} current={d} toText={toText} onRestored={ed.replaceItem} />
          <button className="btn btn-sm only-mobile" onClick={() => setMobilePane('main')}>編集に戻る</button>
        </aside>
      </div>
      {bulk && <BulkInput characters={characters} onClose={() => setBulk(false)} onAdd={(list) => { setSteps((s) => [...s, ...list]); setBulk(false); toast.ok(`${list.length}行を追加しました`); }} />}
    </EditorShell>
  );
}

function SpeakerSelect({ st, onChange, characters, disabled }) {
  const mode = st.characterId ? st.characterId : st.speaker ? '__custom' : '';
  return (
    <span className="row speaker">
      <select value={mode} onChange={(e) => {
        const v = e.target.value;
        if (v === '') onChange({ ...st, characterId: null, speaker: '' });
        else if (v === '__custom') onChange({ ...st, characterId: null, speaker: st.speaker || '？？？' });
        else onChange({ ...st, characterId: v, speaker: '' });
      }} disabled={disabled} aria-label="話者">
        <option value="">（地の文）</option>
        {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value="__custom">その他（名前を入力）</option>
      </select>
      {(mode === '__custom' || st.characterId) && (
        <input className="input-sm speaker-name" value={st.speaker || ''} onChange={(e) => onChange({ ...st, speaker: e.target.value })} placeholder={st.characterId ? '表示名を変える場合のみ' : '話者名'} disabled={disabled} />
      )}
    </span>
  );
}

function CharSelect({ value, onChange, characters, disabled, allowAll, all, onAll }) {
  return (
    <select value={all ? '__all' : value || ''} onChange={(e) => (e.target.value === '__all' ? onAll(true) : (onAll?.(false), onChange(e.target.value || null)))} disabled={disabled} aria-label="キャラクター">
      <option value="">キャラクターを選択</option>
      {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      {allowAll && <option value="__all">（全員）</option>}
    </select>
  );
}

function StepFields({ st, onChange, disabled, characters, variables, assets }) {
  const set = (k, v) => onChange({ ...st, [k]: v });
  const num = (k, label, def, extra = {}) => (
    <label className="row small">{label}<input type="number" className="input-num" value={st[k] ?? def} onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} disabled={disabled} {...extra} /></label>
  );
  switch (st.type) {
    case 'text':
      return (
        <div className="step-fields">
          <SpeakerSelect st={st} onChange={onChange} characters={characters} disabled={disabled} />
          <AutoTextarea value={st.text} onChange={(v) => set('text', v)} placeholder={st.characterId || st.speaker ? 'セリフ' : '地の文'} readOnly={disabled} minRows={1} className={st.characterId || st.speaker ? 'serif' : 'narration'} />
        </div>
      );
    case 'bg':
      return (
        <div className="step-fields row wrap">
          <AssetPicker value={st.assetId} onChange={(v) => set('assetId', v)} kinds={['background', 'image']} disabled={disabled} placeholder="背景画像を選択" />
          <select value={st.transition || 'fade'} onChange={(e) => set('transition', e.target.value)} disabled={disabled}>{Object.entries(TRANSITIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {st.transition !== 'none' && num('duration', '時間(ms)', 600, { step: 100, min: 0 })}
        </div>
      );
    case 'show': {
      const charSprites = assets.filter((a) => a.characterId === st.characterId && (a.kind === 'sprite' || a.kind === 'expression'));
      return (
        <div className="step-fields">
          <div className="row wrap">
            <CharSelect value={st.characterId} onChange={(v) => onChange({ ...st, characterId: v, assetId: assets.find((a) => a.characterId === v && a.kind === 'sprite')?.id || assets.find((a) => a.characterId === v && a.kind === 'expression')?.id || null })} characters={characters} disabled={disabled} />
            {charSprites.length > 0 && (
              <div className="expr-chips">
                {charSprites.map((a) => <button key={a.id} type="button" className={`chip-btn ${st.assetId === a.id ? 'on' : ''}`} onClick={() => set('assetId', a.id)} disabled={disabled}>{a.expression || a.name}</button>)}
              </div>
            )}
          </div>
          <div className="row wrap">
            <AssetPicker value={st.assetId} onChange={(v) => set('assetId', v)} kinds={['sprite', 'expression', 'image']} characterId={st.characterId} disabled={disabled} placeholder="立ち絵を選択" />
            <select value={st.position || 'default'} onChange={(e) => set('position', e.target.value)} disabled={disabled}>{Object.entries(POSITIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {st.position === 'custom' && num('x', '横%', 50)}
            {num('y', '縦%', '', { placeholder: '既定' })}
            {num('scale', 'サイズ%', '', { placeholder: '既定' })}
            <select value={st.transition || 'fade'} onChange={(e) => set('transition', e.target.value)} disabled={disabled}>{Object.entries(TRANSITIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </div>
          {st.characterId && charSprites.length === 0 && <span className="muted small">このキャラクターには立ち絵が未登録です。キャラクター設定画面か「立ち絵を選択」からアップロードできます。</span>}
        </div>
      );
    }
    case 'hide':
      return (
        <div className="step-fields row wrap">
          <CharSelect value={st.characterId} onChange={(v) => set('characterId', v)} characters={characters} disabled={disabled} allowAll all={st.all} onAll={(v) => set('all', v)} />
          <select value={st.transition || 'fade'} onChange={(e) => set('transition', e.target.value)} disabled={disabled}>{Object.entries(TRANSITIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
      );
    case 'bgm':
      return (
        <div className="step-fields row wrap">
          <AssetPicker value={st.assetId} onChange={(v) => set('assetId', v)} kinds={['bgm', 'audio']} disabled={disabled} placeholder="BGMを選択" />
          {num('volume', '音量%', 100, { min: 0, max: 100 })}
          {num('fadeIn', 'フェードイン(ms)', 1000, { step: 100, min: 0 })}
          <label className="check small"><input type="checkbox" checked={st.loop !== false} onChange={(e) => set('loop', e.target.checked)} disabled={disabled} /> ループ</label>
        </div>
      );
    case 'bgm_stop':
      return <div className="step-fields row wrap">{num('fadeOut', 'フェードアウト(ms)', 1000, { step: 100, min: 0 })}</div>;
    case 'se':
      return (
        <div className="step-fields row wrap">
          <AssetPicker value={st.assetId} onChange={(v) => set('assetId', v)} kinds={['se', 'audio']} disabled={disabled} placeholder="効果音を選択" />
          {num('volume', '音量%', 100, { min: 0, max: 100 })}
        </div>
      );
    case 'effect':
      return (
        <div className="step-fields row wrap">
          <select value={st.effect} onChange={(e) => set('effect', e.target.value)} disabled={disabled}>{Object.entries(EFFECTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {num('duration', '時間(ms)', 500, { step: 100, min: 100 })}
        </div>
      );
    case 'set': {
      const v = variables.find((x) => x.name === st.var);
      return (
        <div className="step-fields row wrap">
          <select value={st.var || ''} onChange={(e) => set('var', e.target.value)} disabled={disabled}>
            <option value="">変数を選択</option>
            {variables.map((x) => <option key={x.name} value={x.name}>{x.label || x.name}</option>)}
          </select>
          {v?.type === 'flag' ? (
            <select value={String(st.value === true || st.value === 'true')} onChange={(e) => onChange({ ...st, op: 'set', value: e.target.value === 'true' })} disabled={disabled}>
              <option value="true">をONにする</option><option value="false">をOFFにする</option>
            </select>
          ) : (
            <>
              <select value={st.op || 'add'} onChange={(e) => set('op', e.target.value)} disabled={disabled}>{Object.entries(EFFECT_OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <input type="number" className="input-num" value={st.value ?? 0} onChange={(e) => set('value', Number(e.target.value))} disabled={disabled} />
            </>
          )}
        </div>
      );
    }
    case 'wait':
      return <div className="step-fields row wrap">{num('duration', '時間(ms)', 1000, { step: 100, min: 100, max: 10000 })}</div>;
    default:
      return <div className="muted small">{stepSummary(st, characters, assets)}</div>;
  }
}

/** まとまった文章を貼り付けてセリフ・地の文に変換 */
function BulkInput({ characters, onClose, onAdd }) {
  const [text, setText] = useState('');
  const parse = () => {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      let m = line.match(/^(.{1,20}?)[「『](.*)[」』]$/) || line.match(/^(.{1,20}?)[：:]\s*(.+)$/);
      if (m) {
        const name = m[1].trim();
        const c = characters.find((x) => x.name === name || x.data.displayName === name);
        out.push({ id: uid(), type: 'text', characterId: c?.id || null, speaker: c ? '' : name, text: m[2] });
      } else {
        out.push({ id: uid(), type: 'text', characterId: null, speaker: '', text: line });
      }
    }
    return out;
  };
  const list = parse();
  return (
    <Modal title="一括入力" wide onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>キャンセル</button><button className="btn btn-primary" disabled={!list.length} onClick={() => onAdd(list)}>{list.length}行を末尾に追加</button></>}>
      <p className="small">1行ごとに1つのセリフ・地の文になります。<code>名前「セリフ」</code> または <code>名前：セリフ</code> の形式はセリフとして、それ以外は地の文として取り込みます。登録済みのキャラクター名は自動で紐付けます。</p>
      <textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder={'放課後の教室は、夕日に染まっていた。\nさくら「先輩、まだ残ってたんですか？」\n主人公：ああ、ちょっとな。'} autoFocus />
      {list.length > 0 && (
        <div className="bulk-preview">
          {list.slice(0, 30).map((s, i) => <div key={i}><b>{s.characterId ? characters.find((c) => c.id === s.characterId)?.name : s.speaker || '（地の文）'}</b> {s.text}</div>)}
          {list.length > 30 && <div className="muted">…ほか {list.length - 30} 行</div>}
        </div>
      )}
    </Modal>
  );
}
