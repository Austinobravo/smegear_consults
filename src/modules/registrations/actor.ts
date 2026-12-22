import type { ActorType, Prisma } from "@/generated/prisma/client";

/** Who is acting. Every registration operation is scoped to the actor's own records. */
export type RegistrationActor =
  | { type: "USER"; id: string }
  | { type: "ADMIN"; id: string }
  | { type: "API_CLIENT"; id: string };

export const actorType = (actor: RegistrationActor): ActorType => actor.type;

/** The owner columns of an application this actor creates. */
export function applicationOwner(actor: RegistrationActor) {
  switch (actor.type) {
    case "USER":
      return { applicantUserId: actor.id };
    case "ADMIN":
      return { createdByAdminId: actor.id };
    case "API_CLIENT":
      return { apiClientId: actor.id };
  }
}

/** The owner column of an upload this actor creates. */
export function uploadOwner(actor: RegistrationActor) {
  switch (actor.type) {
    case "USER":
      return { ownerUserId: actor.id };
    case "ADMIN":
      return { ownerAdminId: actor.id };
    case "API_CLIENT":
      return { ownerApiClientId: actor.id };
  }
}

export function ownedUploads(actor: RegistrationActor): Prisma.UploadWhereInput {
  return uploadOwner(actor);
}

export function historyActor(actor: RegistrationActor) {
  switch (actor.type) {
    case "USER":
      return { changedByUserId: actor.id };
    case "ADMIN":
      return { changedByAdminId: actor.id };
    case "API_CLIENT":
      return { changedByApiClientId: actor.id };
  }
}

/**
 * Applications this actor may work on as their owner. A customer owns what they
 * applied for, including what staff applied for on their behalf, but not while
 * staff are still preparing it as a draft. Staff own what they applied for; while
 * corrections are requested on an application staff filed, any staff member may
 * enter them (the applicant often sends them by phone or email). Their wider
 * access goes through the staff scope and its permissions.
 */
export function ownedApplications(actor: RegistrationActor): Prisma.RegistrationApplicationWhereInput {
  if (actor.type === "USER") {
    return { applicantUserId: actor.id, NOT: { AND: [{ createdByAdminId: { not: null } }, { status: "DRAFT" }] } };
  }
  if (actor.type === "ADMIN") {
    // In AND, so callers can still add their own OR (search) next to it.
    return { AND: [{ OR: [{ createdByAdminId: actor.id }, { createdByAdminId: { not: null }, status: "ACTION_REQUIRED" }] }] };
  }
  return applicationOwner(actor);
}
