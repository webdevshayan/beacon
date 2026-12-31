"use client";

import { signOutAction } from "@/actions/auth";

export function SignOutButton() {
  return (
    <form action={signOutAction}>
      <button type="submit" className="text-sm text-slate-400 underline hover:text-slate-200">
        Sign out
      </button>
    </form>
  );
}
