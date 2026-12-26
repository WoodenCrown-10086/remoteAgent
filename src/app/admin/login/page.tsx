'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function AdminLoginPage() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `登录失败 (${res.status})`);
        return;
      }
      router.push('/admin');
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-16 max-w-sm rounded-xl border bg-white p-6 shadow-sm">
      <h1 className="text-base font-semibold">管理入口</h1>
      <p className="mt-1 text-xs text-zinc-500">
        输入 <code>ADMIN_TOKEN</code>（服务端环境变量）登录。仅管理员可见。
      </p>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="ADMIN_TOKEN"
          className="w-full rounded border px-2 py-1.5 text-sm"
          autoFocus
        />
        {error && <p className="text-xs text-red-600">{error}</p>}
        <button
          type="submit"
          disabled={busy || !token}
          className="w-full rounded bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-40"
        >
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
      <p className="mt-4 text-[11px] text-zinc-400">
        在 <code>.env.local</code> 里设置 <code>ADMIN_TOKEN=...</code> 后重启服务。
      </p>
    </div>
  );
}
