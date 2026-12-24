import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "河牌之后 · 多人练习室",
  description: "私人云端德州扑克练习，虚拟积分与多种牌风AI。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
