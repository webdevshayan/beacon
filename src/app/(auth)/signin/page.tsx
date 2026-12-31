import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm, SignUpForm } from "@/components/forms/AuthForm";
import { getSessionContext } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const ctx = await getSessionContext();
  if (ctx?.workspace) redirect("/dashboard");
  if (ctx && !ctx.workspace) redirect("/onboarding");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-8 px-6 py-16">
      <div className="text-center">
        <h1 className="text-2xl font-bold">Sign in to Beacon</h1>
        <p className="mt-1 text-sm text-slate-400">Audit how AI search cites your domain.</p>
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-400">Sign in</h2>
        <SignInForm next={next} />
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-400">New here?</h2>
        <SignUpForm />
      </div>
      <p className="text-center text-sm text-slate-500">
        <Link href="/" className="underline hover:text-slate-300">Back to home</Link>
      </p>
    </main>
  );
}
