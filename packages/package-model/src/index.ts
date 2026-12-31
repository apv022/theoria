export type PackageId = string & { readonly __brand: "PackageId" };
export type DraftId = string & { readonly __brand: "DraftId" };

export const packageId = (value: string): PackageId => value as PackageId;
export const draftId = (value: string): DraftId => value as DraftId;

export type PackageKind =
  | "course"
  | "module"
  | "lesson"
  | "question_bank"
  | "asset_collection";
/** "1.2-rc.1" is a candidate: a later 1.2 will be another version, never this one under a new name. */
export type McfVersion = "1.1" | "1.2-rc.1";
export const mcfVersions: readonly McfVersion[] = ["1.1", "1.2-rc.1"];
export const mcfCandidate = "1.2-rc.1" satisfies McfVersion;
/** How a version is named to people. */
export const mcfVersionName = (version: string): string =>
  version === mcfCandidate ? "1.2 candidate" : version;
export type PackageVisibility = "private" | "unlisted" | "public";
export type ValidationState = "unchecked" | "valid" | "invalid" | "unavailable";

export interface PackageAuthor {
  readonly name: string;
  readonly handle?: string;
}

export interface PackageLevel {
  readonly label?: string;
  readonly identifier?: string;
}

export interface PackageLearningOutcome {
  readonly id?: string;
  readonly statement: string;
}

export interface PackageManifest {
  readonly mcf: McfVersion;
  readonly kind: PackageKind;
  readonly id: PackageId;
  readonly title: string;
  readonly language: string;
  readonly version: string;
  readonly description?: string;
  /** Canonical MCF cover asset path from manifest.yaml. */
  readonly cover?: string;
  readonly authors: readonly PackageAuthor[];
  readonly license?: string;
  readonly subjects?: readonly string[];
  readonly keywords?: readonly string[];
  readonly level?: PackageLevel;
  readonly learningOutcomes?: readonly PackageLearningOutcome[];
  readonly estimatedDuration?: string;
}

export interface LocalOwnershipReference {
  readonly type: "user";
  readonly userId: string;
  readonly claimedAt: string;
}

export interface ValidationDiagnostic {
  readonly severity: "error" | "warning" | "info";
  readonly code: string;
  readonly message: string;
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly objectId?: string;
}

export interface ValidationSummary {
  readonly state: ValidationState;
  readonly diagnostics: readonly ValidationDiagnostic[];
  readonly checkedAt?: string;
}

export interface PackageDraft {
  readonly schema: 1;
  readonly id: DraftId;
  readonly title: string;
  readonly kind: PackageKind;
  readonly mcf: McfVersion;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revision: number;
  readonly sourceFiles: readonly DraftSourceFile[];
  readonly normalizedPackage?: unknown;
  readonly sourceMode: "generated" | "imported-preserved" | "source-edited";
  readonly visualEditing: "supported" | "source-only" | "requires-regeneration";
  readonly originalSourceArchive?: Blob;
  readonly originalFilename?: string;
  readonly sourceChecksum?: string;
  readonly latestCompilationId?: string;
  readonly owner?: LocalOwnershipReference;
  readonly publication?: DraftPublicationReference;
  readonly origin?: DraftOriginLineage;
  readonly editor: DraftEditorState;
  readonly commands: readonly DraftCommandRecord[];
  readonly validation: ValidationSummary;
}

export interface DraftOriginLineage {
  readonly packageId: string;
  readonly versionId: string;
  readonly slug: string;
  readonly version: string;
  readonly title: string;
  readonly creatorHandle: string;
  readonly copiedAt: string;
}

export interface DraftPublicationReference {
  readonly remotePackageId: string;
  readonly slug: string;
  readonly lastPublishedVersion: string;
  readonly publishedChecksum: string;
  readonly publishedAt: string;
}

export interface DraftSourceFile {
  readonly path: string;
  readonly kind: "text" | "binary";
  readonly bytes: ArrayBuffer;
  readonly mediaType?: string;
  readonly checksum?: string;
}

export interface DraftEditorState {
  readonly section:
    | "content"
    | "figures"
    | "questions"
    | "assets"
    | "metadata"
    | "source"
    | "preview"
    | "publish";
  readonly selectedPath?: string;
  /** A figure or a worked example of the selected lesson. */
  readonly selectedBlockId?: string;
  readonly selectedChapterId?: string;
  readonly selectedLessonId?: string;
  readonly selectedActivityId?: string;
  readonly selectedQuestionId?: string;
  readonly previewSize: "desktop" | "mobile";
}

export interface DraftCommandRecord {
  readonly id: string;
  readonly label: string;
  readonly at: string;
  readonly revision: number;
}

export interface LibraryEntry {
  readonly packageId: PackageId;
  readonly title: string;
  readonly packageKind: PackageKind;
  readonly mcfVersion: McfVersion;
  readonly version: string;
  readonly addedAt: string;
  readonly lastOpenedAt?: string;
  readonly origin: "imported" | "repository" | "authored";
  readonly owner?: LocalOwnershipReference;
  readonly source:
    | { readonly type: "package"; readonly packageRecordId: PackageId }
    | { readonly type: "compilation"; readonly compilationId: string };
}

export interface LearnerQuestionState {
  readonly response: unknown;
  readonly complete: boolean;
  readonly correct: boolean | null;
  readonly attempted: boolean;
  readonly checked: boolean;
  readonly earned: number | null;
  readonly attempts: number;
  readonly updatedAt: string;
}

export interface LearnerAssessmentState {
  readonly submitted: boolean;
  /** 0 when `possible` is 0: such an assessment has no score. Use `assessmentScore`. */
  readonly score: number;
  readonly possible: number;
  readonly passed: boolean | null;
  readonly pendingManual: boolean;
  /** The score counts the learner's own review of answers a person has to judge. */
  readonly selfReviewed?: boolean;
  /** What was scored automatically, kept so that a changed review can be counted again. */
  readonly automatic?: { readonly earned: number; readonly possible: number };
  readonly attempts: number;
  readonly submittedAt: string;
}

/** The learner's own judgement of a written answer or an assignment. Never a teacher's grade. */
export interface LearnerReview {
  /** Rubric criterion id to the level id that fits. */
  readonly levels?: Readonly<Record<string, string>>;
  /** For an answer without a rubric. */
  readonly points?: number;
  readonly note?: string;
  readonly updatedAt: string;
}

export interface LearnerBookmark {
  readonly createdAt: string;
  /** Set when the learner took the bookmark back, so that another device doesn't bring it back. */
  readonly removedAt?: string;
}

export interface LearnerProgress {
  readonly schema: 1;
  readonly packageId: PackageId;
  readonly packageVersion: string;
  readonly contentId: string;
  readonly revision: number;
  readonly resetGeneration?: number;
  readonly currentLessonId?: string;
  readonly questions: Readonly<Record<string, LearnerQuestionState>>;
  readonly activities: Readonly<Record<string, boolean>>;
  readonly assessments: Readonly<Record<string, LearnerAssessmentState>>;
  readonly lessons: Readonly<Record<string, boolean>>;
  readonly viewedActivities: Readonly<Record<string, boolean>>;
  readonly questionOrders: Readonly<Record<string, readonly string[]>>;
  readonly matchingOrders: Readonly<Record<string, readonly string[]>>;
  readonly orderingOrders: Readonly<Record<string, readonly string[]>>;
  readonly manualCompletions: Readonly<Record<string, boolean>>;
  readonly assignmentSubmissions: Readonly<
    Record<
      string,
      {
        readonly text?: string;
        readonly url?: string;
        readonly files: readonly {
          readonly name: string;
          readonly size: number;
          readonly type: string;
        }[];
        readonly submittedAt: string;
      }
    >
  >;
  /** Assignment text that was typed but not submitted yet. Keys: "lesson:activity". */
  readonly assignmentDrafts?: Readonly<
    Record<
      string,
      {
        readonly text?: string;
        readonly url?: string;
        readonly updatedAt: string;
      }
    >
  >;
  /** Keys: "lesson:activity" for an assignment, "lesson:activity:question" for an answer. */
  readonly reviews?: Readonly<Record<string, LearnerReview>>;
  /** Keys: "lesson" or "lesson:activity". */
  readonly bookmarks?: Readonly<Record<string, LearnerBookmark>>;
  readonly completedAt?: string;
  readonly startedAt: string;
  readonly lastOpenedAt: string;
  readonly updatedAt: string;
}

export interface ImportedPackage {
  readonly id: PackageId;
  readonly manifest: PackageManifest;
  readonly archive: Blob;
  readonly sourceFilename: string;
  readonly sourceChecksum: string;
  readonly archiveSize: number;
  readonly importedAt: string;
  readonly validation: ValidationSummary;
  readonly owner?: LocalOwnershipReference;
}

export interface PackageIdentity {
  readonly id: PackageId;
  readonly title: string;
  readonly version: string;
}

export interface CompilationRecord {
  readonly id: string;
  readonly sourceFilename: string;
  readonly identity: PackageIdentity;
  readonly packageKind: PackageKind;
  readonly mcfVersion: McfVersion;
  readonly sourceChecksum: string;
  readonly sourceArchive?: Blob;
  readonly compiledArtifact: Blob;
  readonly validation: ValidationSummary;
  readonly diagnostics: readonly ValidationDiagnostic[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly syncState: "local" | "queued" | "synced";
  readonly owner?: LocalOwnershipReference;
}

export { mergeProgress } from "./merge-progress";
