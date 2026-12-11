import "server-only";

import type { ScumlData } from "../schemas/scuml";
import { uuidv7 } from "../ids";
import type { PersistContext } from "./context";

export async function persistScuml(ctx: PersistContext, data: ScumlData) {
  const businessId = uuidv7();
  await ctx.tx.businessDetail.create({
    data: {
      id: businessId,
      applicationId: ctx.applicationId,
      rcNumber: data.rcNumber,
      tin: ctx.encrypt("business_details", "tin", businessId, data.tin),
    },
  });
  await ctx.address("COMPANY", data.companyAddress);
  await ctx.person({
    position: 0,
    partyRole: "SIGNATORY",
    fullName: data.fullName,
    nin: data.nin,
    bvn: data.bvn,
    dateOfBirth: data.dateOfBirth,
    phone: data.phone,
    email: data.email,
  });
  const accountId = uuidv7();
  await ctx.tx.bankAccount.create({
    data: {
      id: accountId,
      applicationId: ctx.applicationId,
      bankName: data.bankName,
      accountName: data.accountName,
      accountNumber: ctx.encrypt("bank_accounts", "account_number", accountId, data.accountNumber),
      accountNumberLast4: data.accountNumber.slice(-4),
    },
  });
  ctx.attachFiles([], data);
}
