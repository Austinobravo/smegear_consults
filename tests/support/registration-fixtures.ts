import { randomUUID } from "node:crypto";

import { exampleAnswers, fillFileFields } from "@/modules/registrations/examples";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import type { FormValues } from "@/registration-engine/types";
import { FILE_KINDS, type FileKind } from "@/registration-engine/uploads";

/** A file the fixture referenced: the integration tests stage an Upload row for each. */
export type FixtureUpload = { id: string; mime: string; kinds: readonly FileKind[] };

/**
 * Valid answers for a service (the documented examples), with one file per
 * document field. Returns the values and the uploads they reference (PNG where
 * the field takes images, else PDF).
 */
export function registrationFixture(slug: ServiceSlug, overrides: (values: FormValues) => void = () => {}) {
  const uploads: FixtureUpload[] = [];
  const values = fillFileFields(slug, exampleAnswers(slug), (kinds) => {
    const id = randomUUID();
    const mime = kinds.includes("png") ? FILE_KINDS.png.mime : FILE_KINDS.pdf.mime;
    uploads.push({ id, mime, kinds });
    return id;
  });
  // Last, so a test can also replace file answers.
  overrides(values);
  return { values, uploads };
}
