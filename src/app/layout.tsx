import type { Metadata, Viewport } from "next";
import { Inter, Inter_Tight, JetBrains_Mono } from "next/font/google";
import { Header } from "@/components/header";
import { Logo } from "@/components/logo";
import { TerminalProvider } from "@/components/terminal-context";
import { WalletSync } from "@/components/wallet-button";
import { WalletSessionProvider } from "@/components/wallet-session";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap" });
/** Headings: Inter Tight (free, OFL), a tight neo-grotesk. */
const heading = Inter_Tight({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-heading-face", display: "swap" });

export const metadata: Metadata = {
  title: { default: "PerpPulse · Solana Perps Risk & Prediction Analytics", template: "%s · PerpPulse" },
  description:
    "Check a Solana perp trade's liquidation risk before you open it, protect a live Jupiter Perps position in one signature, and price PREDICT pm-AMM markets.",
};

export const viewport: Viewport = { themeColor: "#0b0d12", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable} ${heading.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <WalletSessionProvider>
        <TerminalProvider>
          <WalletSync />
          <Header />
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-10 pt-8 sm:px-6 sm:pt-10">{children}</main>
          <footer className="mt-20 border-t border-white/[0.06]">
            <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-8 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex items-center gap-2">
                <Logo size={22} textClassName="text-sm text-zinc-300" />
                <span>· Solana Perps &amp; Prediction Markets Hackathon</span>
              </div>
              <p>
                Live data: <span className="text-zinc-300">Alchemy RPC</span> · <span className="text-zinc-300">Jupiter Perps</span> ·{" "}
                <span className="text-zinc-300">Phoenix</span> · <span className="text-zinc-300">PREDICT pm-AMM</span> · Not financial advice.
              </p>
            </div>
          </footer>
        </TerminalProvider>
        </WalletSessionProvider>
      </body>
    </html>
  );
}
