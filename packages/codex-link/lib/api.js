// 和凌波通信:只出站 HTTPS,凭电脑凭证(Authorization: Bearer cxl_…)。
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message ? (Array.isArray(body.message) ? body.message.join(';') : String(body.message)) : `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

export function api(server, token) {
  const base = server.replace(/\/+$/, '');
  return async function call(method, path, body, { timeoutMs = 30_000, signal } = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'actiwave-codex-link', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = { message: text.slice(0, 300) }; }
      if (!res.ok) throw new ApiError(res.status, json);
      return json;
    } finally {
      clearTimeout(t);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}

/**
 * 收发字节(出图的参考图和结果):GET 返回 { bytes, mime };POST 把 body(字节)按 mime 原样发出。
 * headers 里放额外的请求头(值先 encodeURIComponent)。
 */
export function rawApi(server, token) {
  const base = server.replace(/\/+$/, '');
  return async function raw(method, path, { body, mime, headers = {}, timeoutMs = 120_000, signal } = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'user-agent': 'actiwave-codex-link', authorization: `Bearer ${token}`, ...(mime ? { 'content-type': mime } : {}),
          ...Object.fromEntries(Object.entries(headers).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, encodeURIComponent(String(v))])) },
        body,
        signal: ctl.signal,
      });
      if (!res.ok) {
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = { message: text.slice(0, 300) }; }
        throw new ApiError(res.status, json);
      }
      const type = res.headers.get('content-type') ?? '';
      if (type.startsWith('application/json')) return { json: await res.json() };
      return { bytes: Buffer.from(await res.arrayBuffer()), mime: type };
    } finally {
      clearTimeout(t);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}
