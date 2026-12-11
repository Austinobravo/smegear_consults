import { defineRoute } from "@/lib/api/route";
import { getDb } from "@/lib/db/client";
import { failure, success } from "@/lib/http/responses";

/** Liveness and database reachability. Public; reveals nothing beyond up or down. */
export const GET = defineRoute({ auth: "public" }, async ({ requestId }) => {
  const checkedAt = new Date().toISOString();
  try {
    await getDb().$queryRaw`SELECT 1`;
    return success(requestId, { status: "ok", database: "ok", checkedAt });
  } catch {
    return failure(requestId, 503, "UNAVAILABLE", "The database is not reachable.");
  }
});
