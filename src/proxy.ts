import { type NextRequest, NextResponse } from "next/server";

/**
 * Optimistic redirects only: a visitor with no session cookie at all is sent
 * straight to the right sign-in page. Real checks (signature, revocation,
 * permissions) happen in the data access layer on every request, because a
 * cookie being present proves nothing.
 */

function hasCookie(request: NextRequest, marker: string): boolean {
  // Matches the plain, __Secure- and chunked (.0, .1) variants Auth.js may use.
  return request.cookies.getAll().some((cookie) => cookie.name.includes(marker));
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Sign-in and the emailed set-password link must work without a session.
  const publicAdmin = pathname.startsWith("/admin/login") || pathname === "/admin/set-password";
  if (pathname.startsWith("/admin") && !publicAdmin) {
    if (!hasCookie(request, "smegear.admin.session-token")) {
      return NextResponse.redirect(new URL("/admin/login", request.url));
    }
  }

  if (pathname === "/account" || pathname.startsWith("/account/")) {
    if (!hasCookie(request, "smegear.customer.session-token")) {
      const login = new URL("/login", request.url);
      login.searchParams.set("next", pathname + search);
      return NextResponse.redirect(login);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/account/:path*", "/admin/:path*"],
};
