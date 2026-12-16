import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { skipsSessionRefresh } from "@/lib/auth-session";
import { getSupabaseEnv, isSupabaseConfigured } from "@/lib/env";

/**
 * Paths reachable without being signed in.
 *
 * /order is the customer-facing order form — the whole point of it is that you
 * send the link to someone who does NOT have a login. It was missing here, so
 * every customer who clicked it was bounced to a sign-in page they can't get
 * past. Its submit already runs on the service role for exactly this reason.
 */
const PUBLIC_PREFIXES = ["/login", "/auth", "/forgot-password", "/book", "/order"];

function isPublicPath(pathname: string) {
  return PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

/**
 * Refreshes the Supabase auth session on every request and enforces auth:
 * unauthenticated users are redirected to /login. Signed-in users on /login
 * are routed by the login page itself (see there). Sign-in and sign-out posts skip the refresh so the
 * old session cannot be written back.
 */
export async function updateSession(request: NextRequest) {
  // Before real credentials are configured, don't gate anything — let the app
  // render its "finish setup" state instead of erroring on every request.
  if (!isSupabaseConfigured()) {
    return NextResponse.next({ request });
  }

  // Sign-out and sign-in write the session cookies themselves. Refreshing
  // first was restoring the person who was already signed in.
  if (skipsSessionRefresh(request.method, request.nextUrl.pathname)) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });
  const { url, anonKey } = getSupabaseEnv();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        supabaseResponse = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, options);
        }
      },
    },
  });

  // IMPORTANT: do not run code between createServerClient and getUser().
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  if (!user && !isPublicPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // A signed-in person may stay on /login. The login page sends them home when
  // their profile loads and explains when it doesn't. Bouncing /login to "/"
  // here looped forever for a login with no profile ("/" sends them back).

  return supabaseResponse;
}
