import { Component, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

// ---- トースト通知 ----
const ToastCtx = createContext(null);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, type = 'info', ms = 4000) => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, type }]);
    if (ms) setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), ms);
  }, []);
  const api = useRef(null);
  api.current ??= {
    info: (m) => push(m, 'info'),
    ok: (m) => push(m, 'ok'),
    error: (m) => push(typeof m === 'string' ? m : m?.message || 'エラーが発生しました', 'error', 7000),
  };
  return (
    <ToastCtx.Provider value={api.current}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`} onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}>
            {t.type === 'error' ? '⚠ ' : t.type === 'ok' ? '✓ ' : ''}
            {t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---- モーダル ----
export function Modal({ title, onClose, children, footer, wide, className = '' }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'modal-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          {onClose && <button className="icon-btn" onClick={onClose} aria-label="閉じる">✕</button>}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---- 確認ダイアログ（Promise ベース） ----
const ConfirmCtx = createContext(null);
export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setState({ ...opts, resolve })), []);
  const close = (v) => {
    state?.resolve(v);
    setState(null);
  };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {state && <ConfirmDialog {...state} onDone={close} />}
    </ConfirmCtx.Provider>
  );
}
function ConfirmDialog({ title, message, okLabel = 'OK', danger, typeToConfirm, onDone }) {
  const [typed, setTyped] = useState('');
  const can = !typeToConfirm || typed === typeToConfirm;
  return (
    <Modal
      title={title || '確認'}
      onClose={() => onDone(false)}
      footer={
        <>
          <button className="btn" onClick={() => onDone(false)}>キャンセル</button>
          <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={!can} onClick={() => onDone(true)} autoFocus={!typeToConfirm}>
            {okLabel}
          </button>
        </>
      }
    >
      <div className="confirm-msg">{message}</div>
      {typeToConfirm && (
        <label className="field">
          <span>確認のため「<b>{typeToConfirm}</b>」と入力してください</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
        </label>
      )}
    </Modal>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);

// ---- 小物 ----
export function Empty({ icon = '📄', title, children, action }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <div className="empty-title">{title}</div>
      {children && <div className="empty-text">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** 内容に合わせて高さが伸びるテキストエリア */
export function AutoTextarea({ value, onChange, minRows = 2, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={ref} rows={minRows} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest} />;
}

export function Spinner({ label = '読み込み中…' }) {
  return (
    <div className="spinner-wrap">
      <div className="spinner" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="error-box">
      <span>⚠ {error.message || String(error)}</span>
      {onRetry && <button className="btn btn-sm" onClick={onRetry}>再試行</button>}
    </div>
  );
}

export function ProgressBar({ value }) {
  return (
    <div className="progress"><div className="progress-bar" style={{ width: `${Math.round((value || 0) * 100)}%` }} /></div>
  );
}

export function Lightbox({ src, alt, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <img src={src} alt={alt} />
      <button className="lightbox-close" aria-label="閉じる">✕</button>
    </div>
  );
}

export function useAsync(fn, deps) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const run = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    return fn().then(
      (data) => { setState({ loading: false, error: null, data }); return data; },
      (error) => setState({ loading: false, error, data: null }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

/** 行単位の差分（LCS）。[{type: 'same'|'add'|'del', text}] */
export function diffLines(a, b) {
  const A = String(a ?? '').split('\n');
  const B = String(b ?? '').split('\n');
  if (A.length * B.length > 4_000_000) return [...A.map((t) => ({ type: 'del', text: t })), ...B.map((t) => ({ type: 'add', text: t }))];
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ type: 'same', text: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ type: 'del', text: A[i++] });
    else out.push({ type: 'add', text: B[j++] });
  }
  while (i < n) out.push({ type: 'del', text: A[i++] });
  while (j < m) out.push({ type: 'add', text: B[j++] });
  return out;
}

export function DiffView({ before, after, beforeLabel = '変更前', afterLabel = '変更後' }) {
  const d = diffLines(before, after);
  const changed = d.some((x) => x.type !== 'same');
  return (
    <div className="diff">
      <div className="diff-legend"><span className="diff-del">− {beforeLabel}</span><span className="diff-add">＋ {afterLabel}</span></div>
      {!changed && <div className="muted">差分はありません</div>}
      <pre>
        {d.map((x, i) => (
          <div key={i} className={`diff-${x.type}`}>{x.type === 'add' ? '+ ' : x.type === 'del' ? '- ' : '  '}{x.text}</div>
        ))}
      </pre>
    </div>
  );
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  return Promise.resolve();
}

/** 画面の描画中に予期しないエラーが起きた場合に、白紙ではなく案内を表示する */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidUpdate(prev) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="pad">
        <div className="error-box">
          <span>⚠ 画面の表示中にエラーが発生しました：{String(this.state.error.message || this.state.error)}。入力途中の内容はブラウザに一時保存されています。</span>
          <button className="btn btn-sm" onClick={() => window.location.reload()}>再読み込み</button>
        </div>
      </div>
    );
  }
}
