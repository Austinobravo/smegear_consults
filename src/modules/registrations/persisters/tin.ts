import "server-only";

import type { TinData } from "../schemas/tin";
import type { PersistContext } from "./context";

export async function persistTin(ctx: PersistContext, data: TinData) {
  if (data.applicantType === "individual") {
    await ctx.person({ position: 0, fullName: data.fullName, phone: data.phone, nin: data.nin });
    await ctx.responses({ applicantType: data.applicantType, state: data.state! });
  } else {
    await ctx.responses({ applicantType: data.applicantType });
  }
  ctx.attachFiles([], data);
}
