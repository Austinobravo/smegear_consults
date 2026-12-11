import "server-only";

import type { CacBusinessNameData } from "../schemas/cac-business-name";
import type { PersistContext } from "./context";

export async function persistCacBusinessName(ctx: PersistContext, data: CacBusinessNameData) {
  await ctx.tx.businessDetail.create({
    data: {
      applicationId: ctx.applicationId,
      natureOfBusiness: data.natureOfBusiness,
      functionalEmail: data.functionalEmail,
      proposedNames: {
        create: [
          { rank: 1, name: data.proposedName1 },
          { rank: 2, name: data.proposedName2 },
        ],
      },
    },
  });
  await ctx.address("BUSINESS", data.businessAddress);
  const personId = await ctx.person({
    position: 0,
    partyRole: "PROPRIETOR",
    surname: data.surname,
    firstName: data.firstName,
    otherName: data.otherName,
    dateOfBirth: data.dateOfBirth,
    gender: data.gender,
    phone: data.phone,
    residentialAddress: data.residentialAddress,
  });
  ctx.attachFiles([], data, { personId });
}
