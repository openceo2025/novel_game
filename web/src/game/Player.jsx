import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StageView } from './Stage.jsx';
import { AudioManager } from './audio.js';
import {
  newState, advance, choose, stateAt, loadSaves, writeSave, deleteSave, restoreSave, loadPrefs, savePrefs,
  SAVE_SLOTS, readSetKey, saveStoreKey,
} from './engine.js';

const KIND_LABEL = { good: 'GOOD END', bad: 'BAD END', true: 'TRUE END', normal: 'END', none: '' };

/**
 * ノベルゲームのプレイヤー
 * @param mode 'preview'（制作中プレビュー）| 'public'（公開ゲーム）— セーブデータの保存先を分ける
 * @param startAt {sceneId, stepIndex} 指定時はタイトルを飛ばしてその位置から開始
 */
export default function Player({ game, mode, startAt, onExit, exitLabel = '閉じる' }) {
  const pid = game.project.id;
  const rootRef = useRef(null);
  const [layout, setLayout] = useState({ portrait: false, w: 0, h: 0 });
  const [prefs, setPrefsState] = useState(loadPrefs);
  const [screen, setScreen] = useState(startAt ? 'game' : 'title');
  const [overlay, setOverlay] = useState(null);
  const [st, setSt] = useState(() => newState(game));
  const [stop, setStop] = useState(null);
  const [typed, setTyped] = useState(0);
  const [auto, setAuto] = useState(false);
  const [skip, setSkip] = useState(false);
  const [effect, setEffect] = useState(null);
  const [notice, setNotice] = useState(null);
  const [hideUi, setHideUi] = useState(false);
  const audio = useMemo(() => new AudioManager(), []);
  const timers = useRef(new Set());
  const readSet = useRef(null);
  const stRef = useRef(st);
  stRef.current = st;

  const textSpeed = prefs.textSpeed ?? game.settings?.textSpeed ?? 40;
  const autoWait = prefs.autoWait ?? game.settings?.autoWait ?? 1500;

  if (!readSet.current) {
    try { readSet.current = new Set(JSON.parse(localStorage.getItem(readSetKey(mode, pid)) || '[]')); } catch { readSet.current = new Set(); }
  }
  const markRead = useCallback((at) => {
    if (!at || readSet.current.has(at)) return;
    readSet.current.add(at);
    try { localStorage.setItem(readSetKey(mode, pid), JSON.stringify([...readSet.current].slice(-20000))); } catch {}
  }, [mode, pid]);

  const later = useCallback((fn, ms) => {
    const t = setTimeout(() => { timers.current.delete(t); fn(); }, ms);
    timers.current.add(t);
    return t;
  }, []);
  const clearTimers = useCallback(() => { for (const t of timers.current) clearTimeout(t); timers.current.clear(); }, []);

  useEffect(() => () => { clearTimers(); audio.dispose(); }, [audio, clearTimers]);
  useEffect(() => { audio.setVolumes(prefs.bgmVolume / 100, prefs.seVolume / 100); }, [prefs.bgmVolume, prefs.seVolume, audio]);

  const flash = useCallback((msg) => { setNotice(msg); later(() => setNotice(null), 2200); }, [later]);

  const playBgmState = useCallback((b) => {
    if (!b) return audio.stopBgm(300);
    const a = game.assets[b.assetId];
    if (a) audio.playBgm(a.url, { assetId: b.assetId, volume: b.volume, loop: b.loop, fadeIn: b.fadeIn, assetVolume: a.meta?.volume ?? 100 });
  }, [audio, game]);

  const sink = useMemo(() => ({
    bgm: playBgmState,
    bgmStop: (ms) => audio.stopBgm(ms),
    se: ({ assetId, volume }) => {
      const a = game.assets[assetId];
      if (a) audio.playSe(a.url, volume * ((a.meta?.volume ?? 100) / 100));
    },
    effect: (name, ms) => {
      const id = Math.random();
      setEffect({ name, ms, id });
      later(() => setEffect((e) => (e?.id === id ? null : e)), ms + 50);
    },
  }), [audio, game, later, playBgmState]);

  const run = useCallback((from, opts) => {
    const r = advance(game, from, sink, opts);
    setSt(r.state);
    setStop(r);
    if (r.stop === 'text') setTyped(0);
    if (r.stop === 'wait') later(() => run(r.state), r.ms);
    if (r.stop === 'choice' || (from.sceneId !== r.state.sceneId)) writeSave(mode, pid, 'auto', game, r.state);
    if (r.stop === 'choice' || r.stop === 'ending' || r.stop === 'end' || r.stop === 'error') setSkip(false);
    if (r.stop === 'ending') {
      setAuto(false);
      try {
        const k = `ngs-endings:${mode}:${pid}`;
        const seen = new Set(JSON.parse(localStorage.getItem(k) || '[]'));
        seen.add(r.state.ending.sceneId);
        localStorage.setItem(k, JSON.stringify([...seen]));
      } catch {}
    }
  }, [game, sink, later, mode, pid]);

  // ---- 画面サイズ（スマホ縦向きではメッセージ欄をステージの下に配置） ----
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect;
      setLayout({ portrait: w / h < 1.1, w, h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- 開始 ----
  const startNew = useCallback(() => {
    audio.unlock();
    clearTimers();
    audio.stopBgm(400);
    setOverlay(null);
    setAuto(false);
    setSkip(false);
    setScreen('game');
    if (!game.startSceneId) {
      setStop({ stop: 'error', message: '開始ノードがありません' });
      return;
    }
    run(newState(game));
  }, [audio, clearTimers, game, run]);

  const loadFrom = useCallback((save) => {
    audio.unlock();
    try {
      const s = restoreSave(game, save);
      clearTimers();
      setOverlay(null);
      setAuto(false);
      setSkip(false);
      setScreen('game');
      playBgmState(s.stage.bgm);
      run(s, { skipCleanup: true });
      flash('ロードしました');
    } catch (e) {
      flash(e.message);
    }
  }, [audio, game, clearTimers, playBgmState, run, flash]);

  useEffect(() => {
    if (!startAt) return;
    const s = stateAt(game, startAt.sceneId, startAt.stepIndex || 0);
    s.text = null;
    playBgmState(s.stage.bgm);
    run(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // タイトル画面のBGM
  useEffect(() => {
    if (screen !== 'title') return;
    const id = game.settings?.titleBgmAssetId;
    const a = id && game.assets[id];
    if (a) audio.playBgm(a.url, { assetId: id, volume: 100, loop: true, fadeIn: 800, assetVolume: a.meta?.volume ?? 100 });
    else audio.stopBgm(400);
  }, [screen, game, audio]);

  const goTitle = useCallback(() => {
    clearTimers();
    setOverlay(null);
    setAuto(false);
    setSkip(false);
    setStop(null);
    setSt(newState(game));
    setScreen('title');
  }, [clearTimers, game]);

  // ---- テキスト送り ----
  const textLen = st.text?.text?.length ?? 0;
  const textDone = stop?.stop === 'text' && typed >= textLen;

  useEffect(() => {
    if (stop?.stop !== 'text' || typed >= textLen) return;
    if (skip || textSpeed <= 0) return setTyped(textLen);
    const per = textSpeed < 16 ? Math.ceil(16 / Math.max(1, textSpeed)) : 1;
    const t = setTimeout(() => setTyped((n) => Math.min(textLen, n + per)), Math.max(16, textSpeed));
    return () => clearTimeout(t);
  }, [stop, typed, textLen, textSpeed, skip]);

  const proceed = useCallback(() => {
    audio.unlock();
    if (overlay || screen !== 'game') return;
    if (hideUi) return setHideUi(false);
    if (stop?.stop !== 'text') return;
    if (typed < textLen) return setTyped(textLen);
    markRead(stRef.current.text?.at);
    run(stRef.current);
  }, [audio, overlay, screen, hideUi, stop, typed, textLen, markRead, run]);

  // オート
  useEffect(() => {
    if (!auto || skip || overlay || !textDone) return;
    const t = setTimeout(proceed, autoWait + textLen * 25);
    return () => clearTimeout(t);
  }, [auto, skip, overlay, textDone, autoWait, textLen, proceed]);

  // スキップ（既読のみ。設定で未読もスキップ可能）
  useEffect(() => {
    if (!skip || overlay || stop?.stop !== 'text') return;
    const at = st.text?.at;
    if (!prefs.skipUnread && at && !readSet.current.has(at)) {
      setSkip(false);
      flash('未読の文章で停止しました');
      return;
    }
    const t = setTimeout(() => { markRead(at); run(stRef.current); }, 45);
    return () => clearTimeout(t);
  }, [skip, overlay, stop, st.text, prefs.skipUnread, markRead, run, flash]);

  const pick = (c) => {
    audio.unlock();
    run(choose(game, st, c));
  };

  // ---- キーボード ----
  useEffect(() => {
    const down = (e) => {
      if (e.target.closest?.('input, textarea, select')) return;
      if (e.key === 'Escape') { if (overlay) setOverlay(null); else if (hideUi) setHideUi(false); return; }
      if (screen !== 'game' || overlay) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); proceed(); }
      else if (e.key === 'Control' && !e.repeat) setSkip(true);
      else if (e.key === 'a' || e.key === 'A') setAuto((x) => !x);
      else if (e.key === 'l' || e.key === 'L' || e.key === 'ArrowUp') setOverlay('log');
      else if (e.key === 's' || e.key === 'S') setOverlay('save');
      else if (e.key === 'h' || e.key === 'H') setHideUi((x) => !x);
      else if (/^[1-9]$/.test(e.key) && stop?.stop === 'choice') {
        const c = st.choices?.[Number(e.key) - 1];
        if (c) pick(c);
      }
    };
    const up = (e) => { if (e.key === 'Control') setSkip(false); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  const onWheel = (e) => { if (e.deltaY < 0 && screen === 'game' && !overlay) setOverlay('log'); };

  // ---- レイアウト計算 ----
  const { portrait, w, h } = layout;
  let stageW, stageH;
  // 縦長画面では背景を中央でトリミングしてステージを縦に広げ、残りをメッセージ欄にする
  if (portrait) { stageW = w; stageH = Math.max(w * 9 / 16, Math.min(h - 250, w * 1.3)); }
  else { stageW = Math.min(w, h * 16 / 9); stageH = stageW * 9 / 16; }
  const fontSize = portrait ? 16 : Math.max(14, Math.min(26, stageW * 0.022));

  const quick = (
    <div className="pl-quick" onClick={(e) => e.stopPropagation()}>
      <button className={auto ? 'on' : ''} onClick={() => setAuto(!auto)} title="オート (A)">オート</button>
      <button className={skip ? 'on' : ''} onClick={() => setSkip(!skip)} title="スキップ (Ctrl長押し)">スキップ</button>
      <button onClick={() => setOverlay('log')} title="バックログ (L)">ログ</button>
      <button onClick={() => setOverlay('save')} title="セーブ (S)">セーブ</button>
      <button onClick={() => setOverlay('load')}>ロード</button>
      <button onClick={() => { writeSave(mode, pid, 'quick', game, st); flash('クイックセーブしました'); }}>Qセーブ</button>
      <button onClick={() => setOverlay('settings')}>設定</button>
      <button className="hide-xs" onClick={() => setHideUi(true)} title="ウィンドウを隠す (H)">非表示</button>
      <button onClick={() => setOverlay('title-confirm')}>タイトル</button>
      {onExit && <button onClick={onExit}>{exitLabel}</button>}
    </div>
  );

  const message = st.text && stop?.stop === 'text' && (
    <div className={`pl-msg ${game.settings?.messageStyle === 'light' ? 'pl-msg-light' : ''}`} style={{ fontSize }}>
      {st.text.speaker && <div className="pl-name" style={st.text.color ? { borderColor: st.text.color, color: st.text.color } : undefined}>{st.text.speaker}</div>}
      <div className="pl-text">
        {st.text.text.slice(0, typed)}
        {textDone && <span className="pl-caret">▼</span>}
      </div>
    </div>
  );

  return (
    <div ref={rootRef} className={`player ${portrait ? 'pl-portrait' : 'pl-landscape'}`} onPointerDown={() => audio.unlock()} onWheel={onWheel}>
      {screen === 'title' && (
        <TitleScreen game={game} mode={mode} onStart={startNew} onContinue={loadFrom} onLoad={() => setOverlay('load')} onSettings={() => setOverlay('settings')} onExit={onExit} exitLabel={exitLabel} />
      )}
      {screen === 'game' && (
        <div className="pl-frame" style={{ width: portrait ? w : stageW, height: portrait ? h : stageH }}>
          <div className="pl-stage-wrap" style={{ width: stageW, height: stageH }} onClick={proceed}>
            <StageView game={game} stage={st.stage} effect={effect}>
              {!portrait && !hideUi && message}
              {!portrait && !hideUi && stop?.stop !== 'ending' && quick}
            </StageView>
            {stop?.stop === 'choice' && (
              <div className="pl-choices" onClick={(e) => e.stopPropagation()}>
                {st.choices.map((c, i) => (
                  <button key={c.id} className="pl-choice" onClick={() => pick(c)} style={{ fontSize: Math.max(15, fontSize) }}>
                    <span className="pl-choice-num">{i + 1}</span>{c.text}
                  </button>
                ))}
              </div>
            )}
          </div>
          {portrait && (
            <div className="pl-below" onClick={proceed}>
              {!hideUi && (message || <div className="pl-msg pl-msg-empty" style={{ fontSize }} />)}
              {!hideUi && stop?.stop !== 'ending' && quick}
            </div>
          )}
          {(stop?.stop === 'ending' || stop?.stop === 'end') && (
            <div className="pl-ending">
              <div className="pl-ending-kind">{KIND_LABEL[st.ending?.kind] ?? 'END'}</div>
              <div className="pl-ending-title">{st.ending?.title}</div>
              {stop.stop === 'end' && <div className="pl-ending-note">（このシーンには次の遷移が設定されていません）</div>}
              <div className="pl-ending-actions">
                <button onClick={goTitle}>タイトルへ戻る</button>
                {onExit && <button onClick={onExit}>{exitLabel}</button>}
              </div>
            </div>
          )}
          {stop?.stop === 'error' && (
            <div className="pl-ending">
              <div className="pl-ending-title">⚠ {stop.message}</div>
              <div className="pl-ending-actions"><button onClick={goTitle}>タイトルへ戻る</button>{onExit && <button onClick={onExit}>{exitLabel}</button>}</div>
            </div>
          )}
        </div>
      )}

      {overlay === 'log' && <LogOverlay log={st.log} onClose={() => setOverlay(null)} />}
      {(overlay === 'save' || overlay === 'load') && (
        <SaveLoadOverlay game={game} mode={mode} kind={overlay} canSave={screen === 'game' && stop?.stop !== 'ending'} onSave={(slot) => { const ok = writeSave(mode, pid, slot, game, st); flash(ok ? 'セーブしました' : 'セーブに失敗しました（ブラウザの保存容量を確認してください）'); }} onLoad={loadFrom} onSwitch={setOverlay} onClose={() => setOverlay(null)} />
      )}
      {overlay === 'settings' && <SettingsOverlay prefs={prefs} game={game} onChange={(p) => { setPrefsState(p); savePrefs(p); }} onClose={() => setOverlay(null)} />}
      {overlay === 'title-confirm' && (
        <div className="pl-overlay" onClick={() => setOverlay(null)}>
          <div className="pl-dialog" onClick={(e) => e.stopPropagation()}>
            <p>タイトル画面に戻りますか？<br /><small>セーブしていない進行状況は失われます（オートセーブは選択肢・シーン切り替え時に保存されています）。</small></p>
            <div className="pl-dialog-actions"><button onClick={() => setOverlay(null)}>キャンセル</button><button onClick={goTitle}>タイトルへ</button></div>
          </div>
        </div>
      )}
      {notice && <div className="pl-notice">{notice}</div>}
      {skip && <div className="pl-indicator">SKIP ▶▶</div>}
      {auto && !skip && <div className="pl-indicator">AUTO ▶</div>}
    </div>
  );
}

function TitleScreen({ game, mode, onStart, onContinue, onLoad, onSettings, onExit, exitLabel }) {
  const bg = game.assets[game.settings?.titleBgAssetId];
  const saves = loadSaves(mode, game.project.id);
  const latest = Object.values(saves).sort((a, b) => b.savedAt - a.savedAt)[0];
  return (
    <div className="pl-title" style={bg ? { backgroundImage: `url("${bg.url}")` } : undefined}>
      <div className="pl-title-inner">
        <h1 className="pl-title-text">{game.project.title}</h1>
        {game.project.genre && <div className="pl-title-genre">{game.project.genre}</div>}
        <div className="pl-title-menu">
          <button onClick={onStart}>はじめから</button>
          <button onClick={() => latest && onContinue(latest)} disabled={!latest}>つづきから</button>
          <button onClick={onLoad}>ロード</button>
          <button onClick={onSettings}>設定</button>
          {onExit && <button onClick={onExit}>{exitLabel}</button>}
        </div>
        {mode === 'preview' && <div className="pl-title-note">制作中プレビュー（セーブデータは公開版とは別に保存されます）</div>}
      </div>
    </div>
  );
}

function LogOverlay({ log, onClose }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.scrollTo(0, ref.current.scrollHeight); }, []);
  return (
    <div className="pl-overlay" onClick={onClose}>
      <div className="pl-panel" onClick={(e) => e.stopPropagation()}>
        <div className="pl-panel-head"><h2>バックログ</h2><button onClick={onClose}>閉じる</button></div>
        <div className="pl-log" ref={ref}>
          {log.length === 0 && <p className="pl-muted">まだ履歴はありません</p>}
          {log.map((l, i) => (
            <div key={i} className={`pl-log-item ${l.choice ? 'pl-log-choice' : ''}`}>
              {l.speaker && <div className="pl-log-name">{l.speaker}</div>}
              <div>{l.text}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SaveLoadOverlay({ game, mode, kind, canSave, onSave, onLoad, onSwitch, onClose }) {
  const pid = game.project.id;
  const [saves, setSaves] = useState(() => loadSaves(mode, pid));
  const [confirmSlot, setConfirmSlot] = useState(null);
  const [ioError, setIoError] = useState(null);
  const fileRef = useRef(null);
  // 単体HTML版（アーティファクト等）ではファイルのダウンロードができないため書き出しを出さない
  const canExport = !window.__NGS_STANDALONE__;
  const refresh = () => setSaves(loadSaves(mode, pid));
  const slots = [...(kind === 'load' ? ['auto', 'quick'] : []), ...Array.from({ length: SAVE_SLOTS }, (_, i) => String(i + 1))];
  const label = (s) => (s === 'auto' ? 'オート' : s === 'quick' ? 'クイック' : `No.${s}`);

  const click = (slot) => {
    const sv = saves[slot];
    if (kind === 'load') { if (sv) onLoad(sv); return; }
    if (!canSave) return;
    if (sv) return setConfirmSlot(slot);
    onSave(slot);
    refresh();
  };
  const exportSaves = () => {
    const blob = new Blob([JSON.stringify({ format: 'ngs-saves', projectId: pid, mode, saves: loadSaves(mode, pid) }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${game.project.title}_savedata.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importSaves = async (file) => {
    try {
      const j = JSON.parse(await file.text());
      if (j.format !== 'ngs-saves' || j.projectId !== pid) throw new Error('この作品のセーブデータではありません');
      localStorage.setItem(saveStoreKey(mode, pid), JSON.stringify({ ...loadSaves(mode, pid), ...j.saves }));
      setIoError(null);
      refresh();
    } catch (e) {
      setIoError(`読み込めませんでした: ${e.message}`);
    }
  };

  return (
    <div className="pl-overlay" onClick={onClose}>
      <div className="pl-panel pl-panel-wide" onClick={(e) => e.stopPropagation()}>
        <div className="pl-panel-head">
          <div className="pl-tabs">
            <button className={kind === 'save' ? 'on' : ''} onClick={() => onSwitch('save')} disabled={!canSave}>セーブ</button>
            <button className={kind === 'load' ? 'on' : ''} onClick={() => onSwitch('load')}>ロード</button>
          </div>
          <button onClick={onClose}>閉じる</button>
        </div>
        <div className="pl-slots">
          {slots.map((s) => {
            const sv = saves[s];
            return (
              <div key={s} className={`pl-slot ${sv ? '' : 'pl-slot-empty'}`} onClick={() => click(s)} role="button" tabIndex={0}>
                <div className="pl-slot-no">{label(s)}</div>
                {sv ? (
                  <>
                    <div className="pl-slot-scene">{sv.sceneName}</div>
                    <div className="pl-slot-text">{sv.preview}</div>
                    <div className="pl-slot-date">{new Date(sv.savedAt).toLocaleString('ja-JP')}</div>
                    <button className="pl-slot-del" onClick={(e) => { e.stopPropagation(); deleteSave(mode, pid, s); refresh(); }} aria-label="削除">✕</button>
                  </>
                ) : <div className="pl-slot-text">{kind === 'save' ? 'ここにセーブ' : 'データなし'}</div>}
              </div>
            );
          })}
        </div>
        <div className="pl-save-note">
          セーブデータはこのブラウザ内（localStorage）に保存され、ブラウザを閉じても残ります。別の端末・別のブラウザとは共有されず、ブラウザのサイトデータを削除すると消えます。
          {canExport && '端末を移る場合は「書き出し」したファイルを移動先で「読み込み」してください。'}
          <div className="pl-save-tools">
            {canExport && <button onClick={exportSaves}>セーブデータを書き出し</button>}
            <button onClick={() => fileRef.current.click()}>読み込み</button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files[0] && importSaves(e.target.files[0])} />
          </div>
          {ioError && <div className="pl-io-error">⚠ {ioError}</div>}
        </div>
        {confirmSlot && (
          <div className="pl-dialog pl-dialog-float">
            <p>{label(confirmSlot)} に上書きしますか？</p>
            <div className="pl-dialog-actions">
              <button onClick={() => setConfirmSlot(null)}>キャンセル</button>
              <button onClick={() => { onSave(confirmSlot); setConfirmSlot(null); refresh(); }}>上書き</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SettingsOverlay({ prefs, game, onChange, onClose }) {
  const ts = prefs.textSpeed ?? game.settings?.textSpeed ?? 40;
  const aw = prefs.autoWait ?? game.settings?.autoWait ?? 1500;
  const set = (k, v) => onChange({ ...prefs, [k]: v });
  return (
    <div className="pl-overlay" onClick={onClose}>
      <div className="pl-panel" onClick={(e) => e.stopPropagation()}>
        <div className="pl-panel-head"><h2>設定</h2><button onClick={onClose}>閉じる</button></div>
        <div className="pl-settings">
          <label>文字送り速度 <span>{ts === 0 ? '瞬間表示' : `${ts}ms/文字`}</span>
            <input type="range" min="0" max="120" step="5" value={120 - ts} onChange={(e) => set('textSpeed', 120 - Number(e.target.value))} />
            <small>右ほど速い</small>
          </label>
          <label>オート待ち時間 <span>{(aw / 1000).toFixed(1)}秒</span>
            <input type="range" min="300" max="5000" step="100" value={aw} onChange={(e) => set('autoWait', Number(e.target.value))} />
          </label>
          <label>BGM音量 <span>{prefs.bgmVolume}%</span>
            <input type="range" min="0" max="100" value={prefs.bgmVolume} onChange={(e) => set('bgmVolume', Number(e.target.value))} />
          </label>
          <label>効果音音量 <span>{prefs.seVolume}%</span>
            <input type="range" min="0" max="100" value={prefs.seVolume} onChange={(e) => set('seVolume', Number(e.target.value))} />
          </label>
          <label className="pl-check"><input type="checkbox" checked={prefs.skipUnread} onChange={(e) => set('skipUnread', e.target.checked)} /> 未読の文章もスキップする</label>
          <button onClick={() => onChange({ ...prefs, textSpeed: null, autoWait: null, bgmVolume: 70, seVolume: 80, skipUnread: false })}>初期設定に戻す</button>
          <div className="pl-help">
            <b>操作方法</b><br />
            PC: クリック / Enter / Space で進む、Ctrl長押しでスキップ、A オート、L またはホイール上でバックログ、S セーブ、H ウィンドウ非表示、1〜9 で選択肢<br />
            スマートフォン: 画面タップで進む、下部のボタンで各機能
          </div>
        </div>
      </div>
    </div>
  );
}
