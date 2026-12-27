import type { Metadata } from "next";
import "./globals.css";
import "./prism-veil.css";

export const metadata: Metadata = {
  title: "Coding Agent · PRISM VEIL",
  description: "在暮色里，看见思考发光。Coding Agent 负责拆解、编码、验证并交付。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="v-body min-h-full flex flex-col">{children}</body>
    </html>
  );
}
