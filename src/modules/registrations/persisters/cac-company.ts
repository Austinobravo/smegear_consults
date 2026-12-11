import "server-only";

import type { CacCompanyData } from "../schemas/cac-company";
import type { PersistContext } from "./context";

export async function persistCacCompany(ctx: PersistContext, data: CacCompanyData) {
  await ctx.tx.businessDetail.create({
    data: {
      applicationId: ctx.applicationId,
      natureOfBusiness: data.natureOfBusiness,
      objectives: data.objectives,
      functionalEmail: data.functionalEmail,
      proposedNames: { create: [{ rank: 1, name: data.proposedName }] },
    },
  });
  await ctx.address("BUSINESS", data.businessAddress);

  // Positions run across the whole application so the form order is kept.
  let position = 0;
  for (const director of data.directors) {
    const personId = await ctx.person({
      position: position++,
      surname: director.surname,
      firstName: director.firstName,
      otherName: director.otherName,
      dateOfBirth: director.dateOfBirth,
      gender: director.gender,
      nationality: director.nationality,
      phone: director.phone,
      email: director.email,
      residentialAddress: director.homeAddress,
    });
    await ctx.tx.director.create({ data: { personId } });
    ctx.attachFiles(["directors"], director, { personId });
  }

  for (const shareholder of data.shareholders) {
    const personId = await ctx.person({
      position: position++,
      surname: shareholder.surname,
      firstName: shareholder.firstName,
      otherName: shareholder.otherName,
      dateOfBirth: shareholder.dateOfBirth,
      gender: shareholder.gender,
      nationality: shareholder.nationality,
      phone: shareholder.phone,
      email: shareholder.email,
      residentialAddress: shareholder.homeAddress,
    });
    await ctx.tx.shareholder.create({ data: { personId, sharesAllotted: shareholder.sharesAllotted } });
    ctx.attachFiles(["shareholders"], shareholder, { personId });
  }

  const { witness } = data;
  const witnessId = await ctx.person({
    position: position++,
    surname: witness.surname,
    firstName: witness.firstName,
    otherName: witness.otherName,
    dateOfBirth: witness.dateOfBirth,
    gender: witness.gender,
    phone: witness.phone,
    email: witness.email,
    idNumber: witness.idNumber,
    residentialAddress: witness.homeAddress,
  });
  await ctx.tx.witness.create({ data: { personId: witnessId } });
  ctx.attachFiles(["witness"], witness, { personId: witnessId });
}
