"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";

interface AuthFormProps {
  mode: "login" | "signup";
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const isSignup = mode === "signup";
  const formTitleId = useId();
  const emailErrorId = useId();
  const passwordErrorId = useId();
  const passwordHelpId = useId();

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function validateEmail(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return "Email address is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return "Enter a valid email address.";
    }
    return null;
  }

  function validatePassword(value: string): string | null {
    if (!value) return "Password is required.";
    if (isSignup && value.length < 8) {
      return "Password must be at least 8 characters.";
    }
    return null;
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setServerError(null);

    const nextEmailError = validateEmail(email);
    const nextPasswordError = validatePassword(password);
    setEmailError(nextEmailError);
    setPasswordError(nextPasswordError);

    if (nextEmailError) {
      emailRef.current?.focus();
      return;
    }
    if (nextPasswordError) {
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setServerError(data.error ?? "Unable to complete request.");
        return;
      }

      router.push("/documents");
      router.refresh();
    } catch {
      setServerError("Network error. Check that the API server is running.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const passwordDescribedBy = [
    isSignup ? passwordHelpId : null,
    passwordError ? passwordErrorId : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <Link
          href="/"
          className="text-xs font-medium text-stone-500 hover:text-stone-800"
        >
          ← DocVault
        </Link>

        <h1
          id={formTitleId}
          className="mt-3 text-2xl font-semibold tracking-tight text-stone-950"
        >
          {isSignup ? "Create your account" : "Sign in"}
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          {isSignup
            ? "Your documents and chat history stay strictly private to your account."
            : "Sign in to access your documents and ask questions."}
        </p>

        <form
          onSubmit={handleSubmit}
          noValidate
          aria-labelledby={formTitleId}
          className="mt-6 space-y-5"
        >
          {serverError && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
            >
              {serverError}
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block text-sm font-medium text-stone-800"
            >
              Email
            </label>
            <input
              ref={emailRef}
              id="auth-email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="next"
              required
              value={email}
              aria-invalid={emailError ? "true" : "false"}
              aria-describedby={emailError ? emailErrorId : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                if (emailError) setEmailError(null);
              }}
              onBlur={() => {
                if (email.length > 0) setEmailError(validateEmail(email));
              }}
              className="mt-1.5 block min-h-12 w-full rounded-lg border border-stone-300 bg-white px-3.5 py-2.5 text-base text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 aria-[invalid=true]:border-red-600"
            />
            {emailError && (
              <p id={emailErrorId} className="mt-1.5 text-sm text-red-700">
                {emailError}
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="auth-password"
                className="block text-sm font-medium text-stone-800"
              >
                Password
              </label>
              <button
                type="button"
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
                className="text-xs font-medium text-stone-600 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
              >
                {showPassword ? "Hide password" : "Show password"}
              </button>
            </div>
            {isSignup && (
              <p id={passwordHelpId} className="mt-1 text-xs text-stone-500">
                At least 8 characters.
              </p>
            )}
            <input
              ref={passwordRef}
              id="auth-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete={isSignup ? "new-password" : "current-password"}
              enterKeyHint="done"
              required
              minLength={isSignup ? 8 : 1}
              value={password}
              aria-invalid={passwordError ? "true" : "false"}
              aria-describedby={passwordDescribedBy || undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                if (passwordError) setPasswordError(null);
              }}
              onBlur={() => {
                if (password.length > 0) {
                  setPasswordError(validatePassword(password));
                }
              }}
              className="mt-1.5 block min-h-12 w-full rounded-lg border border-stone-300 bg-white px-3.5 py-2.5 text-base text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 aria-[invalid=true]:border-red-600"
            />
            {passwordError && (
              <p id={passwordErrorId} className="mt-1.5 text-sm text-red-700">
                {passwordError}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting
              ? isSignup
                ? "Creating account..."
                : "Signing in..."
              : isSignup
                ? "Create account"
                : "Sign in"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-stone-600">
          {isSignup ? (
            <>
              Already have an account?{" "}
              <Link
                href="/login"
                className="font-medium text-stone-900 underline underline-offset-2"
              >
                Sign in
              </Link>
            </>
          ) : (
            <>
              Need an account?{" "}
              <Link
                href="/signup"
                className="font-medium text-stone-900 underline underline-offset-2"
              >
                Create account
              </Link>
            </>
          )}
        </p>
      </div>
    </main>
  );
}
