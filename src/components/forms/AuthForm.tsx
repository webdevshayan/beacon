"use client";

import { useActionState } from "react";
import { signInAction, signUp, type AuthFormState } from "@/actions/auth";
import { Button } from "@/components/ui/primitives";

const initial: AuthFormState = { ok: false };

export function SignInForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(signInAction, initial);
  return (
    <form action={formAction} className="space-y-4">
      <label className="block text-sm text-slate-300">
        Email
        <input name="email" type="email" required autoComplete="email"
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
      </label>
      <label className="block text-sm text-slate-300">
        Password
        <input name="password" type="password" required autoComplete="current-password"
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
      </label>
      {state.error ? <p className="text-sm text-red-400">{state.error}</p> : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
      {next ? <input type="hidden" name="next" value={next} /> : null}
    </form>
  );
}

export function SignUpForm() {
  const [state, formAction, pending] = useActionState(signUp, initial);
  return (
    <form action={formAction} className="space-y-4">
      <label className="block text-sm text-slate-300">
        Email
        <input name="email" type="email" required autoComplete="email"
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
      </label>
      <label className="block text-sm text-slate-300">
        Password <span className="text-slate-500">(at least 10 characters)</span>
        <input name="password" type="password" required minLength={10} autoComplete="new-password"
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
      </label>
      {state.error ? <p className="text-sm text-red-400">{state.error}</p> : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Creating account…" : "Create account"}
      </Button>
    </form>
  );
}
