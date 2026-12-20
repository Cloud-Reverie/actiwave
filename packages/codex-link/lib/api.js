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
