"use server";

import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { eq } from "drizzle-orm";
import { signIn, signOut } from "@/lib/auth";
import { ensureDb, getDb } from "@/db";
import { users } from "@/db/schema";
import { hashPassword } from "@/lib/password";
import { ulid } from "@/lib/ulid";
import { signUpInput, signInInput } from "@/lib/validation";

export type AuthFormState = { ok: boolean; error?: string };

/**
 * signUp (#4/#5): user row + session-less->credentials session. Passwords
 * >=10 chars, scrypt-hashed; email lowercased+unique.
 */
export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const parsed = signUpInput.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  await ensureDb();
  const db = getDb();
  const email = parsed.data.email;
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existing.length > 0) {
    return { ok: false, error: "An account with that email already exists." };
  }
  await db.insert(users).values({
    id: ulid(),
    email,
    passwordHash: hashPassword(parsed.data.password),
    createdAt: Date.now(),
  });
  try {
    await signIn("credentials", { email, password: parsed.data.password, redirectTo: "/onboarding" });
  } catch (err) {
    if (err instanceof AuthError) {
      return { ok: false, error: "Sign-in after signup failed; please sign in manually." };
    }
    throw err; // redirect error — rethrow per NextAuth contract
  }
  return { ok: true };
}

export async function signInAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const parsed = signInInput.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid email and password." };
  }
  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: "/dashboard",
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return { ok: false, error: "Wrong email or password." };
    }
    throw err;
  }
  return { ok: true };
}

export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: "/" });
}
