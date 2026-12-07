import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Greenhouse 01 | Smart Greenhouse",
  description: "ระบบติดตามและควบคุมโรงเรือนมะเขือเทศอัจฉริยะ",
  other: { "codex-preview": "development" },
  icons: { icon: "/favicon.png", shortcut: "/favicon.png" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="th">
      <body>
        {children}
        {process.env.GREENHOUSE_WEB_MODE !== "read-only" ? <script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async /> : null}
      </body>
    </html>
  );
}
