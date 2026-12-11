import "server-only";

import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";

import { getEnv } from "@/lib/env";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import {
  ADMIN_SESSION,
  revokeAdminSession,
  validateAdminSession,
  verifyAdminCode,
} from "@/modules/authentication/admin-auth.service";
import { otpSchema } from "@/modules/authentication/auth.schema";

import { authCookies, pinAuthOrigin } from "./shared";

export class AdminSignInError extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

/**
 * Staff Auth.js instance: `/api/admin-auth`, ADMIN_AUTH_SECRET, `smegear.admin.*`
 * cookies, 8-hour sessions. Its only provider takes a login challenge and its
 * emailed code; the password step happens before, in startAdminChallenge.
 * Permissions are never put in the token: they are read from the database per request.
 */
export const {
  handlers: adminHandlers,
  auth: adminAuth,
  signIn: adminSignIn,
  signOut: adminSignOut,
} = NextAuth(() => {
  pinAuthOrigin();
  return {
    basePath: "/api/admin-auth",
    secret: getEnv().ADMIN_AUTH_SECRET,
    trustHost: true,
    session: { strategy: "jwt", maxAge: ADMIN_SESSION.maxAgeSeconds },
    cookies: authCookies("smegear.admin"),
    pages: { signIn: "/admin/login", error: "/admin/login" },
    providers: [
      Credentials({
        id: "admin-otp",
        credentials: { challengeId: {}, code: {} },
        async authorize(raw, request) {
          const parsed = otpSchema.safeParse(raw);
          if (!parsed.success) throw new AdminSignInError("invalid");
          const result = await verifyAdminCode(
            parsed.data.challengeId,
            parsed.data.code,
            requestMetaFromHeaders(request.headers),
          );
          if (!result.ok) {
            throw new AdminSignInError(result.reason === "invalid" ? `invalid:${result.attemptsLeft}` : result.reason);
          }
          return { id: result.adminId, sid: result.sessionId, realm: "admin" };
        },
      }),
    ],
    callbacks: {
      async jwt({ token, user }) {
        if (user) {
          token.sub = user.id;
          token.sid = user.sid;
          token.realm = "admin";
          return token;
        }
        if (token.realm !== "admin") return null;
        const session = await validateAdminSession(token.sid);
        return session ? token : null;
      },
      session({ session, token }) {
        return { ...session, user: { id: token.sub! }, sid: token.sid } as typeof session;
      },
    },
    events: {
      async signOut(message) {
        const sid = "token" in message ? message.token?.sid : undefined;
        if (sid) await revokeAdminSession(sid);
      },
    },
  };
});
