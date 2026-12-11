import "server-only";

import type { TrademarkData } from "../schemas/trademark";
import type { PersistContext } from "./context";

export async function persistTrademark(ctx: PersistContext, data: TrademarkData) {
  await ctx.tx.businessDetail.create({
    data: {
      applicationId: ctx.applicationId,
      trademarkName: data.trademarkName,
      companyEmail: data.email,
      companyPhone: data.phone,
    },
  });
  await ctx.responses({ hasLogo: data.hasLogo });
  await ctx.address("CONTACT", data.contactAddress);
  await ctx.address("BUSINESS", data.address);
  ctx.attachFiles([], data);
}
