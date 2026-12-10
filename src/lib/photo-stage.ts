export type PhotoStageValue = "BEFORE" | "DURING" | "AFTER" | null | undefined;
export type PhotoStageKey = "BEFORE" | "DURING" | "AFTER" | "UNTAGGED";
export type PhotoStageFilter = "ALL" | PhotoStageKey;

export type StageCounts = {
  before: number;
  during: number;
  after: number;
  untagged: number;
};

export type StageBadgeMeta = {
  key: PhotoStageKey;
  label: string;
  short: "B" | "D" | "A" | "";
  pillClass: string;
  thumbBadgeClass: string;
  activeButtonClass: string;
};

const STAGE_BADGES: Record<PhotoStageKey, StageBadgeMeta> = {
  BEFORE: {
    key: "BEFORE",
    label: "Before",
    short: "B",
    pillClass: "border-amber-300 bg-amber-100 text-amber-950",
    thumbBadgeClass: "bg-amber-600/95 text-white",
    activeButtonClass: "border-amber-600 bg-amber-50 text-amber-950 font-semibold",
  },
  DURING: {
    key: "DURING",
    label: "In progress",
    short: "D",
    pillClass: "border-sky-300 bg-sky-100 text-sky-950",
    thumbBadgeClass: "bg-sky-600/95 text-white",
    activeButtonClass: "border-sky-600 bg-sky-50 text-sky-950 font-semibold",
  },
  AFTER: {
    key: "AFTER",
    label: "After",
    short: "A",
    pillClass: "border-emerald-300 bg-emerald-100 text-emerald-950",
    thumbBadgeClass: "bg-emerald-700/95 text-white",
    activeButtonClass: "border-emerald-600 bg-emerald-50 text-emerald-950 font-semibold",
  },
  UNTAGGED: {
    key: "UNTAGGED",
    label: "Untagged",
    short: "",
    pillClass: "border-slate-300 bg-slate-100 text-slate-700",
    thumbBadgeClass: "",
    activeButtonClass: "border-slate-500 bg-slate-100 text-slate-900 font-semibold",
  },
};

export function photoStageKey(stage: PhotoStageValue): PhotoStageKey {
  if (stage === "BEFORE" || stage === "DURING" || stage === "AFTER") return stage;
  return "UNTAGGED";
}

export function photoStageBadge(stage: PhotoStageValue): StageBadgeMeta {
  return STAGE_BADGES[photoStageKey(stage)];
}

export function countPhotoStages(items: readonly { stage?: PhotoStageValue }[]): StageCounts {
  return items.reduce<StageCounts>(
    (counts, item) => {
      if (item.stage === "BEFORE") counts.before += 1;
      else if (item.stage === "DURING") counts.during += 1;
      else if (item.stage === "AFTER") counts.after += 1;
      else counts.untagged += 1;
      return counts;
    },
    { before: 0, during: 0, after: 0, untagged: 0 },
  );
}

export type StageCountPill = {
  key: PhotoStageKey;
  label: string;
  count: number;
  pillClass: string;
};

export function stageCountPills(counts: StageCounts): StageCountPill[] {
  const hasTagged = counts.before + counts.during + counts.after > 0;
  const rows: { key: PhotoStageKey; count: number }[] = [
    { key: "BEFORE", count: counts.before },
    { key: "DURING", count: counts.during },
    { key: "AFTER", count: counts.after },
    ...(hasTagged ? [{ key: "UNTAGGED" as const, count: counts.untagged }] : []),
  ];
  return rows
    .filter((row) => row.count > 0)
    .map((row) => ({
      key: row.key,
      label: STAGE_BADGES[row.key].label,
      count: row.count,
      pillClass: STAGE_BADGES[row.key].pillClass,
    }));
}

export function isBeforeOnlySubmission(counts: StageCounts): boolean {
  return counts.before > 0 && counts.after === 0 && counts.during === 0;
}

export function matchesStageFilter(stage: PhotoStageValue, filter: PhotoStageFilter): boolean {
  if (filter === "ALL") return true;
  return photoStageKey(stage) === filter;
}
