'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';

const NAV_ITEMS = [
  { href: '/admin', label: '概览', match: (p: string) => p === '/admin' },
  { href: '/admin/agents', label: 'Agents', match: (p: string) => p.startsWith('/admin/agents') },
  { href: '/admin/tools', label: 'Tools', match: (p: string) => p.startsWith('/admin/tools') },
  { href: '/admin/skills', label: 'Skills', match: (p: string) => p.startsWith('/admin/skills') },
  {
    href: '/admin/methodologies',
    label: '方法论',
    match: (p: string) => p.startsWith('/admin/methodologies'),
  },
];

/**
 * 管理台外壳 · PRISM VEIL 暮色折光
 * 登录页不加载导航；其余路由共用暮色光场与编辑式导航。路由、鉴权、页面数据逻辑均保持原样。
 */
export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  if (pathname === '/admin/login') {
    return <>{children}</>;
  }

  return (
    <div className="v-admin-app">
      <div className="v-atmosphere" aria-hidden="true">
        <span className="v-atmo-orb v-orb-cyan" />
        <span className="v-atmo-orb v-orb-amethyst" />
        <span className="v-atmo-orb v-orb-petal" />
        <span className="v-atmo-orb v-orb-almond" />
        <span className="v-atmo-silk v-silk-a" />
        <span className="v-atmo-silk v-silk-b" />
        <span className="v-atmo-silk v-silk-c" />
        <span className="v-atmo-grain" />
      </div>

      <div className="v-admin-scroll">
        <header className="v-admin-nav">
          <Link href="/admin" className="v-admin-brand" aria-label="返回平台总览">
            <span className="v-brand-mark" aria-hidden="true">P</span>
            <span className="v-brand-copy">
              <strong>Coding Agent</strong>
              <small>PLATFORM · 管理台</small>
            </span>
          </Link>

          <nav className="v-admin-links" aria-label="管理台主导航">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`v-admin-navlink${item.match(pathname) ? ' is-active' : ''}`}
                aria-current={item.match(pathname) ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="v-admin-right">
            <Link href="/" className="v-admin-back">
              返回工作台 <ArrowUpRight size={12} />
            </Link>
            <span className="v-admin-avatar" title="本地管理台" aria-label="本地管理台">P</span>
          </div>
        </header>

        <main className="v-admin-main">{children}</main>
      </div>
    </div>
  );
}
