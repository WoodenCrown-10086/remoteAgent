import AdminShell from './admin-shell';

export const metadata = { title: 'Agent Platform · PRISM VEIL 暮色折光' };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
