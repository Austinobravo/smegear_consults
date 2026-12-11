import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface User {
    /** UserSession or AdminSession id, re-validated on every request. */
    sid?: string;
    realm?: "customer" | "admin";
  }
  interface Session {
    sid?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    sid?: string;
    realm?: "customer" | "admin";
  }
}
