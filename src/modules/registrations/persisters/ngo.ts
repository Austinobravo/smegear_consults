import "server-only";

import type { TrusteeRole } from "@/generated/prisma/client";

import type { NgoData } from "../schemas/ngo";
import type { PersistContext } from "./context";

type TrusteeData = NgoData["chairman"];

export async function persistNgo(ctx: PersistContext, data: NgoData) {
  await ctx.tx.businessDetail.create({
    data: {
      applicationId: ctx.applicationId,
      organizationName: data.organizationName,
      objectives: data.aimsAndObjectives,
      proposedNames:
        data.hasReservedName === "no" && data.proposedNames
          ? { create: data.proposedNames.map((p, index) => ({ rank: index + 1, name: p.name })) }
          : undefined,
    },
  });
  await ctx.responses({ organizationType: data.organizationType, hasReservedName: data.hasReservedName });
  await ctx.address("OFFICE", data.officeAddress);

  const trustees: { role: TrusteeRole; path: string; person: TrusteeData }[] = [
    { role: "CHAIRMAN", path: "chairman", person: data.chairman },
    { role: "SECRETARY", path: "secretary", person: data.secretary },
    ...(data.otherTrustees ?? []).map((person) => ({ role: "MEMBER" as const, path: "otherTrustees", person })),
  ];
  for (const [position, { role, path, person }] of trustees.entries()) {
    const personId = await ctx.person({
      position,
      fullName: person.fullName,
      nin: person.nin,
      phone: person.phone,
      email: person.email,
      dateOfBirth: person.dateOfBirth,
      residentialAddress: person.residentialAddress,
    });
    await ctx.tx.trustee.create({ data: { personId, applicationId: ctx.applicationId, role } });
    ctx.attachFiles([path], person, { personId });
  }
}
