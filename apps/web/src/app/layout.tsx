import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DocVault — Chat With Your Documents",
  description:
    "Upload private documents and ask plain-language questions with grounded citations.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-50 text-stone-900 antialiased">
        {children}
      </body>
    </html>
  );
}
