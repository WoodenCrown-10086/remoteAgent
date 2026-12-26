import Link from 'next/link';

export const metadata = { title: 'Agent Platform Admin' };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
          <Link href="/admin" className="font-semibold">
            ⚙️ Agent Platform Admin
          </Link>
          <nav className="flex items-center gap-3 text-xs text-zinc-600">
            <Link href="/admin" className="hover:text-black">
              概览
            </Link>
            <Link href="/admin/agents" className="hover:text-black">
              Agents
            </Link>
            <Link href="/admin/tools" className="hover:text-black">
              Tools
            </Link>
            <Link href="/admin/skills" className="hover:text-black">
              Skills
            </Link>
            <Link href="/admin/methodologies" className="hover:text-black">
              方法论
            </Link>
          </nav>
          <Link href="/" className="ml-auto text-xs text-zinc-400 hover:text-zinc-700">
            ← 返回聊天
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
