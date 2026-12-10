"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";

interface AppHeaderProps {
  email: string;
}

export function AppHeader({ email }: AppHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  async function handleDeleteAccount() {
    setDeleteError(null);
    setDeleting(true);
    try {
      const res = await fetch("/api/auth/account", { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setDeleteError(data.error ?? "Failed to delete account.");
        return;
      }
      dialogRef.current?.close();
      router.push("/signup");
      router.refresh();
    } catch {
      setDeleteError("Network error while deleting account.");
    } finally {
      setDeleting(false);
    }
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

        <div className="flex items-center gap-2.5">
          <span className="hidden text-sm text-stone-600 sm:inline">{email}</span>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Sign out
          </button>
          <button
            type="button"
            onClick={() => {
              setDeleteError(null);
              dialogRef.current?.showModal();
            }}
            className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Delete account
          </button>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="m-auto w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 text-stone-900 shadow-xl"
      >
        <h1 id={titleId} className="text-lg font-semibold text-stone-950">
          Delete your account?
        </h1>
        <p className="mt-2 text-sm text-stone-600">
          This permanently deletes your account (<span className="font-medium">{email}</span>),
          all uploaded files, search indexes, and chat history. This cannot be undone.
        </p>

        {deleteError && (
          <p
            role="status"
            aria-live="polite"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
          >
            {deleteError}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2.5">
          <button
            type="button"
            autoFocus
            disabled={deleting}
            onClick={() => dialogRef.current?.close()}
            className="rounded-lg border border-stone-300 px-3.5 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleDeleteAccount()}
            className="rounded-lg bg-red-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:opacity-60"
          >
            {deleting ? "Deleting..." : "Delete account"}
          </button>
        </div>
      </dialog>
    </header>
  );
}
