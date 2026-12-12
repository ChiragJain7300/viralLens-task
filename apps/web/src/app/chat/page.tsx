"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { AppHeader } from "../../components/AppHeader";
import {
  FormattedAnswer,
  type CitationItem,
} from "../../components/FormattedAnswer";

interface UserInfo {
  id: string;
  email: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: CitationItem[];
  isNew?: boolean;
}

interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export default function ChatPage() {
  const router = useRouter();
  const inputId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const citationRefs = useRef<Map<string, HTMLDetailsElement>>(new Map());

  const [user, setUser] = useState<UserInfo | null>(null);
  const [readyDocCount, setReadyDocCount] = useState<number>(0);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [highlightedCitationKey, setHighlightedCitationKey] = useState<
    string | null
  >(null);

  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/chat/conversations", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        conversations: ConversationSummary[];
      };
      setConversations(data.conversations);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const meRes = await fetch("/api/auth/me", { cache: "no-store" });
        if (meRes.status === 401) {
          router.replace("/login");
          return;
        }
        if (!meRes.ok) {
          if (active) setError("Could not verify your session.");
          return;
        }
        const meData = (await meRes.json()) as { user: UserInfo };

        const [docsRes, convRes] = await Promise.all([
          fetch("/api/documents", { cache: "no-store" }),
          fetch("/api/chat/conversations", { cache: "no-store" }),
        ]);

        if (active) {
          setUser(meData.user);
          if (docsRes.ok) {
            const docsData = (await docsRes.json()) as {
              documents: Array<{ status: string }>;
            };
            setReadyDocCount(
              docsData.documents.filter((d) => d.status === "ready").length,
            );
          }
          if (convRes.ok) {
            const convData = (await convRes.json()) as {
              conversations: ConversationSummary[];
            };
            setConversations(convData.conversations);
          }
        }
      } catch {
        if (active) setError("Network error while loading chat.");
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  async function selectConversation(id: string) {
    setError(null);
    const res = await fetch(`/api/chat/conversations/${id}`, {
      cache: "no-store",
    });
    if (res.status === 401) {
      router.replace("/login");
      return;
    }
    if (!res.ok) {
      setError("Could not load conversation.");
      return;
    }
    const data = (await res.json()) as { messages: ChatMessage[] };
    setActiveConvId(id);
    setMessages(data.messages);
  }

  function startNewChat() {
    setActiveConvId(null);
    setMessages([]);
    setError(null);
  }

  async function handleDeleteConversation(id: string) {
    const res = await fetch(`/api/chat/conversations/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) return;
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConvId === id) {
      startNewChat();
    }
  }

  function focusCitation(messageId: string, n: number) {
    const key = `${messageId}:${n}`;
    const el = citationRefs.current.get(key);
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    setHighlightedCitationKey(key);
    setTimeout(() => {
      setHighlightedCitationKey((prev) => (prev === key ? null : prev));
    }, 1200);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || sending) return;

    setError(null);
    setSending(true);
    const optimisticUser: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      citations: [],
      isNew: true,
    };
    setMessages((prev) => [...prev, optimisticUser]);
    setQuestion("");

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          conversationId: activeConvId ?? undefined,
        }),
      });
      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        conversationId?: string;
        messageId?: string;
        answer?: string;
        citations?: CitationItem[];
        error?: string;
      };
      if (!res.ok || !data.answer) {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
        setQuestion(trimmed);
        setError(data.error ?? "Failed to get an answer.");
        return;
      }

      if (data.conversationId) {
        setActiveConvId(data.conversationId);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: data.messageId ?? `assistant-${Date.now()}`,
          role: "assistant",
          content: data.answer!,
          citations: data.citations ?? [],
          isNew: true,
        },
      ]);
      void loadConversations();
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setQuestion(trimmed);
      setError("Network error while sending question.");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      formRef.current?.requestSubmit();
    }
  }

  if (loading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-5xl items-center justify-center px-6">
        <p className="text-sm text-stone-500">Loading chat…</p>
      </main>
    );
  }

  if (!user) return null;

  return (
    <div className="flex min-h-screen flex-col bg-stone-50">
      <AppHeader email={user.email} />

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-6 md:flex-row">
        <aside className="w-full shrink-0 md:w-64">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <button
              type="button"
              onClick={startNewChat}
              className="w-full rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
            >
              + New chat
            </button>

            <h2 className="mt-4 text-xs font-semibold uppercase tracking-wider text-stone-500">
              Conversations
            </h2>
            {conversations.length === 0 ? (
              <p className="mt-2 text-xs text-stone-400">
                No conversations yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-1">
                {conversations.map((c) => (
                  <li key={c.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void selectConversation(c.id)}
                      className={`min-w-0 flex-1 truncate rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                        activeConvId === c.id
                          ? "bg-stone-100 font-medium text-stone-950"
                          : "text-stone-600 hover:bg-stone-50 hover:text-stone-900"
                      }`}
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete conversation ${c.title}`}
                      onClick={() => void handleDeleteConversation(c.id)}
                      className="shrink-0 rounded-md px-2 py-1 text-xs text-stone-400 transition-colors hover:bg-red-50 hover:text-red-700"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <main className="flex min-h-[70vh] flex-1 flex-col rounded-2xl border border-stone-200 bg-white shadow-sm">
          <div className="border-b border-stone-200 px-6 py-4">
            <h1 className="text-lg font-semibold text-stone-950">
              Ask Your Documents
            </h1>
            <p className="text-xs text-stone-500">
              {readyDocCount === 0 ? (
                <>
                  No ready documents yet.{" "}
                  <Link href="/documents" className="underline">
                    Upload documents
                  </Link>{" "}
                  first.
                </>
              ) : (
                `${readyDocCount} ready ${
                  readyDocCount === 1 ? "document" : "documents"
                } searchable`
              )}
            </p>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {messages.length === 0 && (
              <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 p-6 text-center text-sm text-stone-500">
                Ask any question about your uploaded files. Answers cite their
                exact source passage, or refuse when the evidence isn&apos;t
                present.
              </div>
            )}

            {messages.map((m) => (
              <article
                key={m.id}
                className={
                  m.role === "user"
                    ? `ml-auto max-w-xl rounded-2xl bg-stone-900 px-4 py-3 text-sm text-white ${m.isNew ? "animate-msg-enter" : ""}`
                    : `max-w-2xl rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3.5 text-sm text-stone-900 ${m.isNew ? "animate-msg-enter" : ""}`
                }
              >
                {m.role === "user" ? (
                  <p className="whitespace-pre-wrap leading-relaxed">
                    {m.content}
                  </p>
                ) : (
                  <FormattedAnswer
                    content={m.content}
                    citations={m.citations}
                    animate={Boolean(m.isNew)}
                    onSelectCitation={(n) => focusCitation(m.id, n)}
                  />
                )}

                {m.role === "assistant" && m.citations.length > 0 && (
                  <div
                    className={`mt-3.5 space-y-2 border-t border-stone-200 pt-3 ${
                      m.isNew ? "animate-answer-block" : ""
                    }`}
                    style={m.isNew ? { animationDelay: "180ms" } : undefined}
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                      Sources
                    </p>
                    {m.citations.map((cit) => {
                      const key = `${m.id}:${cit.n}`;
                      const isHighlighted = highlightedCitationKey === key;
                      return (
                        <details
                          key={cit.n}
                          ref={(node) => {
                            if (node) citationRefs.current.set(key, node);
                            else citationRefs.current.delete(key);
                          }}
                          className={`rounded-lg border px-3 py-2 transition-colors ${
                            isHighlighted
                              ? "border-stone-900 bg-amber-50/60"
                              : "border-stone-200 bg-white"
                          }`}
                        >
                          <summary className="cursor-pointer text-xs font-medium text-stone-800">
                            [{cit.n}] {cit.documentName}
                            {cit.page !== null ? ` · Page ${cit.page}` : ""}
                            {cit.heading ? ` · ${cit.heading}` : ""}
                          </summary>
                          <p className="mt-2 whitespace-pre-wrap border-t border-stone-100 pt-2 text-xs leading-relaxed text-stone-600">
                            {cit.excerpt}
                          </p>
                        </details>
                      );
                    })}
                  </div>
                )}
              </article>
            ))}

            {sending && (
              <div
                role="status"
                aria-live="polite"
                className="animate-msg-enter flex max-w-md items-center gap-2.5 rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-600"
              >
                <span className="flex items-center gap-1" aria-hidden="true">
                  <span
                    className="animate-thinking-dot h-1.5 w-1.5 rounded-full bg-stone-500"
                    style={{ animationDelay: "0ms" }}
                  />
                  <span
                    className="animate-thinking-dot h-1.5 w-1.5 rounded-full bg-stone-500"
                    style={{ animationDelay: "180ms" }}
                  />
                  <span
                    className="animate-thinking-dot h-1.5 w-1.5 rounded-full bg-stone-500"
                    style={{ animationDelay: "360ms" }}
                  />
                </span>
                <span>
                  Searching {readyDocCount}{" "}
                  {readyDocCount === 1 ? "document" : "documents"}…
                </span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form
            ref={formRef}
            onSubmit={handleSubmit}
            className="border-t border-stone-200 p-4"
          >
            {error && (
              <div
                role="status"
                aria-live="polite"
                className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                {error}
              </div>
            )}
            <label htmlFor={inputId} className="sr-only">
              Ask a question about your documents
            </label>
            <div className="flex gap-3">
              <textarea
                id={inputId}
                name="question"
                rows={2}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask a question about your documents…"
                className="min-h-12 flex-1 resize-y rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
              />
              <button
                type="submit"
                disabled={sending || !question.trim()}
                className="self-end rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? "Asking…" : "Ask"}
              </button>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
