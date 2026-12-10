import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-widest text-stone-500">
          Private Document Q&amp;A
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-stone-950">
          Chat With Your Documents
        </h1>
        <p className="mt-3 text-base leading-relaxed text-stone-600">
          Upload contracts, policies, manuals, and reports. Every answer is
          grounded strictly in your own files with exact source citations, or
          a clear refusal when the answer isn&apos;t there.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/signup"
            className="rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Create account
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-800 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Sign in
          </Link>
          <Link
            href="/documents"
            className="rounded-lg px-4 py-2.5 text-sm font-medium text-stone-600 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Documents →
          </Link>
        </div>

        <div className="mt-6 flex flex-wrap gap-3 text-sm text-stone-500">
          <span className="rounded-md bg-stone-100 px-3 py-1.5">
            Strict per-user isolation
          </span>
          <span className="rounded-md bg-stone-100 px-3 py-1.5">
            Table-aware PDF &amp; DOCX parsing
          </span>
          <span className="rounded-md bg-stone-100 px-3 py-1.5">
            Version replacement &amp; hard delete
          </span>
        </div>
      </div>
    </main>
  );
}
