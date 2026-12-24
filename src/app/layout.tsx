import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Geist, Outfit } from "next/font/google";
import { IdleScreen } from "@/components/idle-screen";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });
// Headings and large numbers only.
const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit" });

export const metadata: Metadata = { title: "Notify OS", description: "Notify Labs internal business operating system" };

// viewport-fit=cover lets the layout read the safe-area insets around the notch and home indicator on phones.
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${outfit.variable}`}>
      <body className="min-h-screen font-sans antialiased">
        <TooltipProvider>{children}</TooltipProvider>
        <IdleScreen />
      </body>
    </html>
  );
}
