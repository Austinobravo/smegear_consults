import "server-only";

import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";

import { getEnv } from "@/lib/env";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { loginSchema } from "@/modules/authentication/auth.schema";
import {
  authenticateCustomer,
  CUSTOMER_SESSION,
  revokeCustomerSession,
  validateCustomerSession,
} from "@/modules/authentication/customer-auth.service";

import { authCookies, pinAuthOrigin } from "./shared";

/** Error codes surface in the sign-in form; they never say which part was wrong. */
export class CustomerSignInError extends CredentialsSignin {
  constructor(code: "invalid" | "throttled") {
    super();
    this.code = code;
  }
}

/**
 * Customer Auth.js instance: `/api/auth`, AUTH_SECRET, `smegear.customer.*` cookies.
 * The JWT only carries the user id and a session id; every request re-checks
 * the UserSession row, so sign-out, password resets and "sign out everywhere" take effect at once.
 */
export const {
  handlers: customerHandlers,
  auth: customerAuth,
  signIn: customerSignIn,
  signOut: customerSignOut,
} = NextAuth(() => {
  pinAuthOrigin();
  return {
    basePath: "/api/auth",
    secret: getEnv().AUTH_SECRET,
    trustHost: true,
    session: { strategy: "jwt", maxAge: CUSTOMER_SESSION.maxAgeSeconds },
    cookies: authCookies("smegear.customer"),
    pages: { signIn: "/login", error: "/login" },
    providers: [
      Credentials({
        id: "credentials",
        credentials: { email: {}, password: {} },
        async authorize(raw, request) {
          const parsed = loginSchema.safeParse(raw);
          if (!parsed.success) throw new CustomerSignInError("invalid");
          const result = await authenticateCustomer(
            parsed.data.email,
            parsed.data.password,
            requestMetaFromHeaders(request.headers),
          );
          if (!result.ok) throw new CustomerSignInError(result.reason);
          return { id: result.userId, sid: result.sessionId, realm: "customer" };
        },
      }),
    ],
    callbacks: {
      async jwt({ token, user }) {
        if (user) {
          token.sub = user.id;
          token.sid = user.sid;
          token.realm = "customer";
          return token;
        }
        if (token.realm !== "customer") return null;
        const session = await validateCustomerSession(token.sid);
        return session ? token : null;
      },
      session({ session, token }) {
        return { ...session, user: { id: token.sub! }, sid: token.sid } as typeof session;
      },
    },
    events: {
      async signOut(message) {
        const sid = "token" in message ? message.token?.sid : undefined;
        if (sid) await revokeCustomerSession(sid);
      },
    },
  };
});
