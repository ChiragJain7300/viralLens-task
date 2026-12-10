"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

interface UserInfo {
  id: string;
  email: string;
  createdAt: string;
}

interface DocumentItem {
  id: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

const ALLOWED_ACCEPT = ".pdf,.docx,.txt,.md,.csv";
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DocumentsPage() {
  const router = useRouter();
  const fileInputId = useId();
  const fileHelpId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [user, setUser] = useState<UserInfo | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);

  useEffect(() => {
    let active = true;

    async function loadData() {
      try {
        const meRes = await fetch("/api/auth/me", { cache: "no-store" });
        if (meRes.status === 401) {
          router.replace("/login");
          return;
        }
        if (!meRes.ok) {
          if (active) setLoadError("Could not verify your session.");
          return;
        }
        const meData = (await meRes.json()) as { user: UserInfo };

        const docsRes = await fetch("/api/documents", { cache: "no-store" });
        if (!docsRes.ok) {
          if (active) setLoadError("Could not load your documents.");
          return;
        }
        const docsData = (await docsRes.json()) as { documents: DocumentItem[] };

        if (active) {
          setUser(meData.user);
          setDocuments(docsData.documents);
        }
      } catch {
        if (active) setLoadError("Network error while loading documents.");
      } finally {
        if (active) setLoading(false);
      }
    }

    loadData();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleUpload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatusMessage(null);

    if (!selectedFile) {
      setStatusMessage({ kind: "error", text: "Select a file before uploading." });
      fileInputRef.current?.focus();
      return;
    }
    if (selectedFile.size > MAX_FILE_BYTES) {
      setStatusMessage({
        kind: "error",
        text: "File exceeds the 25 MB size limit.",
      });
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const res = await fetch("/api/documents", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as {
        document?: DocumentItem;
        error?: string;
      };

      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      if (!res.ok || !data.document) {
        setStatusMessage({
          kind: "error",
          text: data.error ?? "Upload failed.",
        });
        return;
      }

      setDocuments((prev) => [data.document!, ...prev]);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setStatusMessage({
        kind: "success",
        text: `Uploaded ${data.document.name}.`,
      });
    } catch {
      setStatusMessage({
        kind: "error",
        text: "Network error while uploading file.",
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(doc: DocumentItem) {
    setStatusMessage(null);
    setDeletingId(doc.id);
    try {
      const res = await fetch(`/api/documents/${doc.id}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusMessage({
          kind: "error",
          text: data.error ?? `Failed to delete ${doc.name}.`,
        });
        return;
      }

      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      setStatusMessage({
        kind: "success",
        text: `Deleted ${doc.name}.`,
      });
    } catch {
      setStatusMessage({
        kind: "error",
        text: `Network error while deleting ${doc.name}.`,
      });
    } finally {
      setDeletingId(null);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  if (loading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-6">
        <p className="text-sm text-stone-500">Loading your documents…</p>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-6">
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
          {loadError}
        </div>
      </main>
    );
  }

  if (!user) return null;

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <Link href="/" className="text-base font-semibold text-stone-950">
            DocVault
          </Link>
          <div className="flex items-center gap-4">
            <span className="text-sm text-stone-600">{user.email}</span>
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

      <main className="mx-auto max-w-4xl space-y-6 px-6 py-10">
        <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-semibold text-stone-950">
            Upload a Document
          </h1>
          <form onSubmit={handleUpload} className="mt-4 space-y-4">
            <div>
              <label
                htmlFor={fileInputId}
                className="block text-sm font-medium text-stone-800"
              >
                Choose file
              </label>
              <p id={fileHelpId} className="mt-1 text-xs text-stone-500">
                Supported formats: PDF, DOCX, TXT, MD, CSV (max 25 MB).
              </p>
              <input
                ref={fileInputRef}
                id={fileInputId}
                name="file"
                type="file"
                accept={ALLOWED_ACCEPT}
                aria-describedby={fileHelpId}
                onChange={(e) => {
                  setSelectedFile(e.target.files?.[0] ?? null);
                  if (statusMessage?.kind === "error") setStatusMessage(null);
                }}
                className="mt-2 block w-full cursor-pointer rounded-lg border border-stone-300 bg-stone-50 p-2 text-sm text-stone-700 file:mr-4 file:rounded-md file:border-0 file:bg-stone-900 file:px-3.5 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={uploading}
                className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {uploading ? "Uploading..." : "Upload document"}
              </button>
            </div>

            {statusMessage && (
              <div
                role="status"
                aria-live="polite"
                className={
                  statusMessage.kind === "error"
                    ? "rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                    : "rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900"
                }
              >
                {statusMessage.text}
              </div>
            )}
          </form>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-stone-950">
              Your Documents ({documents.length})
            </h2>
          </div>

          {documents.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 py-8 text-center text-sm text-stone-500">
              No documents uploaded yet. Upload a PDF, DOCX, TXT, MD, or CSV
              above to get started.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-stone-200">
              {documents.map((doc) => (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-stone-900">
                      {doc.name}
                    </p>
                    <p className="mt-0.5 text-xs text-stone-500">
                      {doc.ext.toUpperCase()} · {formatBytes(doc.size)} ·{" "}
                      <span>{new Date(doc.createdAt).toLocaleString()}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700">
                      {doc.status}
                    </span>
                    <button
                      type="button"
                      disabled={deletingId === doc.id}
                      aria-label={`Delete ${doc.name}`}
                      onClick={() => handleDelete(doc)}
                      className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {deletingId === doc.id ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
