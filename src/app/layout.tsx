import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Fraunces, IBM_Plex_Mono, Inter } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/providers/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { ServiceWorkerRegistration } from "@/components/shared/service-worker";
import { DemoBanner } from "@/components/shared/demo-banner";
import { appUrl } from "@/lib/app-url";

// Validate required env vars at startup (throws if misconfigured)
import "@/lib/env";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

// Display serif for headings and the wordmark (font-serif). The landing page
// also uses its italics and the SOFT/WONK axes.
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  display: "swap",
  style: ["normal", "italic"],
  axes: ["opsz", "SOFT", "WONK"],
});

// Annotations on the landing page (font-plex).
const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  display: "swap",
  weight: ["400", "500"],
});

// Phones: draw edge to edge (viewport-fit=cover); the header, the tab bar and the
// item panel pad themselves with the safe-area insets (notch, home indicator).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f3" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1a17" },
  ],
};

export const metadata: Metadata = {
  title: {
    default: "KeyCrypt — Zero-Knowledge Password Manager",
    template: "%s | KeyCrypt",
  },
  description:
    "Zero-knowledge encrypted password manager. Your secrets never leave your device unencrypted.",
  metadataBase: new URL(appUrl()),
  openGraph: {
    title: "KeyCrypt",
    description:
      "Zero-knowledge encrypted password manager. Your secrets never leave your device unencrypted.",
    siteName: "KeyCrypt",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630 }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "KeyCrypt",
    description:
      "Zero-knowledge encrypted password manager. Your secrets never leave your device unencrypted.",
    images: ["/opengraph-image.png"],
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The nonce is injected by the proxy (src/proxy.ts) and used by Next.js to stamp its own
  // <script> tags, satisfying the nonce-based Content-Security-Policy.
  const nonce = (await headers()).get("x-nonce") ?? "";

  return (
    <html
      lang="en"
      className={`${inter.variable} ${fraunces.variable} ${plexMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col antialiased">
        <ThemeProvider nonce={nonce}>
          <DemoBanner />
          {children}
          <Toaster
            richColors
            position="bottom-right"
            // Phones: above the vault's bottom tabs and the home indicator.
            mobileOffset={{ bottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
          />
          <ServiceWorkerRegistration />
        </ThemeProvider>
      </body>
    </html>
  );
}
