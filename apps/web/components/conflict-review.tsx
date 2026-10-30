"use client";
import { useState } from 'react';
/** 冲突发生后只读比较;保留草稿/换基础版本必须由用户明确选择,不自动重试写请求。 */
export function ConflictReview<T>({ local, load, onReload, onRebase }: { local: unknown; load: () => Promise<T>; onReload: (latest: T) => void; onRebase: (latest: T) => void }) {
  const [latest, setLatest] = useState<T | null>(null), [error, setError] = useState('');
  return <div className="conflict-review">
    <button type="button" onClick={async () => { try { setLatest(await load()); setError(''); } catch(e) { setError(e instanceof Error ? e.message : '读取失败'); } }}>比较最新内容</button>
    {error && <span role="alert">{error}</span>}
    {latest && <><p>本地草稿保留在当前页面。请比较后选择继续编辑的内容。</p><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
      <label>本地草稿<pre style={{ maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{JSON.stringify(local, null, 2)}</pre></label>
      <label>服务器最新内容<pre style={{ maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{JSON.stringify(latest, null, 2)}</pre></label>
    </div><button type="button" onClick={() => onReload(latest)}>使用服务器内容</button><button type="button" onClick={() => onRebase(latest)}>比较后保留草稿继续编辑</button></>}
  </div>;
}
