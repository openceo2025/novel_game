export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const HEADERS = { 'X-Requested-With': 'novel-game-studio' };

export async function api(method, url, body, opts = {}) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { ...HEADERS, 'Content-Type': 'application/json' } : HEADERS,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      keepalive: opts.keepalive,
    });
  } catch {
    throw new ApiError(0, 'サーバーに接続できません。ネットワーク接続を確認してください');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !opts.allow401) window.dispatchEvent(new CustomEvent('ngs:unauthorized'));
    throw new ApiError(res.status, json.error || `エラーが発生しました (${res.status})`, json);
  }
  return json;
}

api.get = (u, o) => api('GET', u, undefined, o);
api.post = (u, b = {}, o) => api('POST', u, b, o);
api.put = (u, b, o) => api('PUT', u, b, o);
api.patch = (u, b, o) => api('PATCH', u, b, o);
api.del = (u, b, o) => api('DELETE', u, b, o);

/** 進捗付きアップロード（XMLHttpRequest を使用） */
export function upload(url, file, fields = {}, { method = 'POST', onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `/api${url}`);
    xhr.setRequestHeader('X-Requested-With', 'novel-game-studio');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let json = {};
      try { json = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(json);
      else reject(new ApiError(xhr.status, json.error || `アップロードに失敗しました (${xhr.status})`, json));
    };
    xhr.onerror = () => reject(new ApiError(0, 'アップロード中にネットワークエラーが発生しました'));
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) form.append(k, typeof v === 'object' ? JSON.stringify(v) : v);
    form.append('file', file);
    xhr.send(form);
  });
}

export const assetUrl = (pid, a) => (a ? `/api/projects/${pid}/assets/${a.id}/file?v=${a.updatedAt || a.v || ''}` : '');

export function fmtDate(t) {
  if (!t) return '';
  const d = new Date(t);
  return d.toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
