'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react';
import PrismVeilArt from '@/components/prism-veil-art';

/**
 * 管理登录 · 夜间温室
 * 仅重排视觉；提交、错误处理、跳转 /admin 的逻辑保持原样。
 */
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
    <div className="v-login-scene">
      <div className="v-login-art" aria-hidden="true">
        <PrismVeilArt idPrefix="login" />
      </div>

      <div className="v-login-inner">
        <section className="v-login-copy">
          <div className="v-login-brand">
            <span className="v-brand-mark" aria-hidden="true">P</span>
            <span>
              <strong>Coding Agent</strong>
              <small>PRISM VEIL · 暮色折光</small>
            </span>
          </div>

          <div className="v-login-hero">
            <div className="v-eyebrow">AGENT PLATFORM / 管理入口</div>
            <h1>
              让每一次调度，
              <br />
              都<em>有迹可循</em>。
            </h1>
            <p>
              维护角色、工具、技能与方法论；看清每一个任务被路由到哪里，以及为什么。
              这里是 Coding Agent 的后台，也是整套工作方式的手稿。
            </p>
          </div>

          <div className="v-login-foot">
            <span>CODING AGENT · PRISM VEIL</span>
            <span>本地优先 · 数据留在你的实例</span>
          </div>
        </section>

        <section className="v-login-glass" aria-labelledby="admin-login-title">
          <div className="v-eyebrow">ADMIN ACCESS / 验证身份</div>
          <h2 id="admin-login-title">进入控制台</h2>
          <p className="v-login-lede">
            输入实例的访问令牌。这里只验证管理员，不会影响普通工作台的会话。
          </p>

          <form onSubmit={submit} className="v-login-form">
            <div className="v-field-group">
              <label className="v-field-label" htmlFor="admin-token">
                访问令牌
                <span className="v-field-hint is-inline" style={{ color: 'rgba(250,201,213,.5)' }}>
                  ADMIN_TOKEN
                </span>
              </label>
              <div className="v-input-wrap">
                <span className="v-input-lead" aria-hidden="true"><Lock size={14} /></span>
                <input
                  id="admin-token"
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  maxLength={4096}
                  placeholder="输入访问令牌"
                  className="v-input"
                  autoFocus
                  autoComplete="current-password"
                  aria-label="访问令牌"
                />
              </div>
            </div>
            {error && (
              <p className="v-login-error" role="alert">{error}</p>
            )}
            <button
              type="submit"
              disabled={busy || !token}
              className="v-btn v-btn-primary"
            >
              {busy ? '登录中…' : '进入管理台'}
              <ArrowRight size={16} />
            </button>
          </form>
          <p className="v-login-footnote">
            <Lock size={12} aria-hidden="true" />
            <span>
              令牌只用于本次验证，不会保存在浏览器或出现在日志中。服务端需设置对应环境变量。
            </span>
          </p>
        </section>
      </div>

      <div className="v-login-bottom">
        <Link href="/">
          <ArrowLeft size={12} />
          返回工作台
        </Link>
        <span>管理员入口 · 仅本实例有效</span>
      </div>
    </div>
  );
}
