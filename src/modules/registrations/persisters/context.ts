import "server-only";

import type { AddressKind, Gender, PartyRole, Prisma } from "@/generated/prisma/client";
import { fieldContext, getCipher, keyed } from "@/lib/crypto";
import type { ServiceDefinition, Field, FileField, FormValues } from "@/registration-engine/types";
import type { FileKind } from "@/registration-engine/uploads";

import { uuidv7 } from "../ids";

export type Tx = Prisma.TransactionClient;

/** One file to attach: its document type, the formats the field accepts, and who or what it belongs to. */
export type DocumentLink = {
  uploadId: string;
  documentType: string;
  kinds: readonly FileKind[];
  personId?: string;
  productId?: string;
};

type StructuredAddress = { houseNumber: string; streetName: string; city: string; lga: string; state: string };

export type PersonInput = {
  position: number;
  partyRole?: PartyRole;
  surname?: string;
  firstName?: string;
  otherName?: string;
  fullName?: string;
  gender?: Gender;
  nationality?: string;
  dateOfBirth?: string;
  nin?: string;
  bvn?: string;
  idNumber?: string;
  phone?: string;
  email?: string;
  residentialAddress?: StructuredAddress;
};

function fieldsAt(definition: ServiceDefinition, path: readonly string[]): readonly Field[] {
  let fields: readonly Field[] = definition.steps.flatMap((s) => s.sections.flatMap((sec) => [...sec.fields]));
  for (const key of path) {
    const group = fields.find((f) => f.key === key);
    if (!group || group.type !== "group") throw new Error(`No group "${path.join(".")}" in ${definition.slug}`);
    fields = group.fields;
  }
  return fields;
}

/**
 * Writes the relational rows of one application inside the submission
 * transaction. Sensitive columns are encrypted with the row id bound in, and
 * NIN/BVN get keyed blind indexes for duplicate checks.
 */
export class PersistContext {
  readonly documents: DocumentLink[] = [];

  constructor(
    readonly tx: Tx,
    readonly applicationId: string,
    readonly definition: ServiceDefinition,
  ) {}

  encrypt(table: string, column: string, rowId: string, value: string): string {
    return getCipher().encrypt(value, fieldContext(table, column, rowId));
  }

  async address(kind: AddressKind, value: StructuredAddress | string): Promise<string> {
    const data =
      typeof value === "string"
        ? { freeform: value }
        : {
            houseNumber: value.houseNumber,
            streetName: value.streetName,
            city: value.city,
            lga: value.lga,
            state: value.state,
          };
    const row = await this.tx.address.create({
      data: { applicationId: this.applicationId, kind, ...data },
      select: { id: true },
    });
    return row.id;
  }

  async person(input: PersonInput): Promise<string> {
    const id = uuidv7();
    const residentialAddressId = input.residentialAddress
      ? await this.address("RESIDENTIAL", input.residentialAddress)
      : undefined;
    const secret = (column: string, value: string | undefined) =>
      value === undefined ? undefined : this.encrypt("persons", column, id, value);
    await this.tx.person.create({
      data: {
        id,
        applicationId: this.applicationId,
        position: input.position,
        partyRole: input.partyRole,
        surname: input.surname,
        firstName: input.firstName,
        otherName: input.otherName,
        fullName: input.fullName,
        gender: input.gender,
        nationality: input.nationality,
        dateOfBirth: secret("date_of_birth", input.dateOfBirth),
        nin: secret("nin", input.nin),
        ninIndex: input.nin ? keyed.blindIndex("nin", input.nin) : undefined,
        bvn: secret("bvn", input.bvn),
        bvnIndex: input.bvn ? keyed.blindIndex("bvn", input.bvn) : undefined,
        idNumber: secret("id_number", input.idNumber),
        phone: input.phone,
        email: input.email,
        residentialAddressId,
      },
    });
    return id;
  }

  /** Answers that have no relational home (yes/no choices, organisation type). */
  async responses(values: Record<string, string>): Promise<void> {
    const data = Object.entries(values).map(([fieldKey, value]) => ({ applicationId: this.applicationId, fieldKey, value }));
    if (data.length > 0) await this.tx.registrationResponse.createMany({ data });
  }

  /**
   * Queues every file answer in the scope at `path` (top level when empty)
   * for attachment, linked to a person or product when given.
   */
  attachFiles(path: readonly string[], values: FormValues, owner: { personId?: string; productId?: string } = {}): void {
    for (const field of fieldsAt(this.definition, path)) {
      if (field.type !== "file") continue;
      const ids = values[field.key];
      if (!Array.isArray(ids)) continue;
      for (const uploadId of ids as string[]) {
        this.documents.push({ uploadId, documentType: (field as FileField).documentType, kinds: field.kinds, ...owner });
      }
    }
  }
}
