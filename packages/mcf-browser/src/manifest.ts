import { packageId, type PackageManifest } from "@theoria/package-model";
import type { ReaderPackage } from "./types";

const stringList = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : undefined;

const packageLevel = (value: unknown): PackageManifest["level"] | undefined => {
  if (typeof value === "string") return { identifier: value };
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const label = typeof record.label === "string" ? record.label : undefined;
  const identifier =
    typeof record.identifier === "string" ? record.identifier : undefined;
  return label || identifier
    ? { ...(label ? { label } : {}), ...(identifier ? { identifier } : {}) }
    : undefined;
};

const learningOutcomes = (
  value: unknown,
): PackageManifest["learningOutcomes"] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const outcomes = value.flatMap((item) => {
    if (typeof item === "string") return [{ statement: item }];
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    if (typeof record.statement !== "string") return [];
    return [
      {
        ...(typeof record.id === "string" ? { id: record.id } : {}),
        statement: record.statement,
      },
    ];
  });
  return outcomes.length ? outcomes : undefined;
};

export function packageManifestFromMcf(value: ReaderPackage): PackageManifest {
  const raw = value as unknown as Record<string, unknown>;
  const subjects = stringList(value.subjects);
  const keywords = stringList(value.keywords);
  const level = packageLevel(value.level);
  const outcomes = learningOutcomes(value.learning_outcomes);
  return {
    mcf: value.mcf,
    kind: value.kind,
    id: packageId(value.id),
    title: value.title,
    language: value.language,
    version: value.version ?? "0.0.0",
    ...(value.description === undefined
      ? {}
      : { description: value.description }),
    ...(typeof raw.cover === "string" ? { cover: raw.cover } : {}),
    authors: (value.authors ?? []).map((name) => ({ name })),
    ...(value.license === undefined ? {} : { license: value.license }),
    ...(subjects ? { subjects } : {}),
    ...(keywords ? { keywords } : {}),
    ...(level ? { level } : {}),
    ...(outcomes ? { learningOutcomes: outcomes } : {}),
    ...(typeof value.estimated_duration === "string"
      ? { estimatedDuration: value.estimated_duration }
      : {}),
  };
}
