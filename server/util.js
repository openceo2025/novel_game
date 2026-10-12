export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const bad = (msg, extra) => new HttpError(400, msg, extra);
export const forbidden = (msg = 'この操作を行う権限がありません') => new HttpError(403, msg);
export const notFound = (msg = '見つかりません') => new HttpError(404, msg);

// async ハンドラのエラーを next に渡す
export const h = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.catch === 'function') r.catch(next);
  } catch (e) {
    next(e);
  }
};

export function str(v, max = 200, def = '') {
  if (v === undefined || v === null) return def;
  return String(v).slice(0, max);
}

export function requireStr(v, label, max = 200) {
  const s = str(v, max).trim();
  if (!s) throw bad(`${label}を入力してください`);
  return s;
}

export function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

// 小さなインメモリ・レートリミッタ
export function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const t = Date.now();
    let e = hits.get(key);
    if (!e || e.reset < t) {
      e = { count: 0, reset: t + windowMs };
      hits.set(key, e);
    }
    e.count++;
    if (e.count > max) throw new HttpError(429, 'リクエストが多すぎます。しばらく待ってから再試行してください');
  };
}
