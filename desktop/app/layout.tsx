import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import Providers from "./provider";

export const metadata: Metadata = {
  title: "BrainOS",
  description: "Your digital Second Brain",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body
        className={`${GeistSans.variable} ${GeistMono.variable} bg-[#0a0c10] text-white antialiased`}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
