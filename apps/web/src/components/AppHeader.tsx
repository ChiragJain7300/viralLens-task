"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

interface AppHeaderProps {
  email: string;
}

export function AppHeader({ email }: AppHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const navLinkClass = (href: string) =>
    pathname === href
      ? "rounded-lg bg-stone-100 px-3 py-1.5 text-sm font-medium text-stone-950"
      : "rounded-lg px-3 py-1.5 text-sm font-medium text-stone-600 hover:bg-stone-50 hover:text-stone-900";

  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-3.5">
        <div className="flex items-center gap-4">
          <Link href="/" className="text-base font-semibold text-stone-950">
            DocVault
          </Link>
          <nav aria-label="Main navigation" className="flex items-center gap-1">
            <Link href="/documents" className={navLinkClass("/documents")}>
              Documents
            </Link>
            <Link href="/chat" className={navLinkClass("/chat")}>
              Chat
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-stone-600 sm:inline">{email}</span>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
