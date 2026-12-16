import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getProfile, getUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/env";
import { NO_PROFILE_MESSAGE, safeLoginDestination } from "@/lib/staff-login";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const destination = safeLoginDestination(next);
  const configured = isSupabaseConfigured();

  // Already signed in with a working profile: go straight in. Signed in with
  // no profile: say so and leave the form up, so they can sign in as someone
  // else (signing in replaces the old session). Never bounce back to "/",
  // which would send them here again.
  let blocked: string | null = null;
  if (configured && (await getUser())) {
    if (await getProfile()) redirect(destination);
    blocked = NO_PROFILE_MESSAGE;
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Sign in</CardTitle>
        <CardDescription>
          Welcome back. Enter your credentials to access the dashboard.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {configured ? (
          <>
            {blocked ? (
              <p className="mb-4 text-sm text-destructive" role="alert">
                {blocked}
              </p>
            ) : null}
            <LoginForm next={destination} />
          </>
        ) : (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">Almost there.</p>
            <p className="mt-1">
              Connect your Supabase project by filling in{" "}
              <code className="rounded bg-muted px-1 py-0.5">.env.local</code>,
              then restart the app. Sign-in will activate automatically.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
