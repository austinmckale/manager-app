import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "./prisma";

export const LEAD_ARCHIVED_ACTION = "lead.archived";
export const LEAD_UNARCHIVED_ACTION = "lead.unarchived";
export const LEAD_CONTACTED_ACTION = "lead.contacted";
export const LEAD_DELETED_ACTION = "lead.deleted";

const ARCHIVE_ACTIONS = [LEAD_ARCHIVED_ACTION, LEAD_UNARCHIVED_ACTION];
const LEAD_HISTORY_ACTIONS = [
  "lead.created",
  "lead.deduped",
  "lead.intake.webhook",
  "lead.details.updated",
  "lead.stage.updated",
  "lead.converted_to_job",
  "lead.linked_to_existing_job",
  LEAD_CONTACTED_ACTION,
  LEAD_ARCHIVED_ACTION,
  LEAD_UNARCHIVED_ACTION,
];

type ActivityRow = {
  action: string;
  createdAt: Date;
  metadata: unknown;
};

/**
 * Pure reducer over chronologically ordered (oldest -> newest) archive/unarchive events.
 * Returns the set of leadIds that are currently archived.
 */
export function resolveArchivedLeadIds(rows: readonly ActivityRow[]): Set<string> {
  const archived = new Set<string>();
  const sorted = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const row of sorted) {
    const leadId =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as { leadId?: unknown }).leadId
        : undefined;
    if (typeof leadId !== "string" || !leadId) continue;
    if (row.action === LEAD_ARCHIVED_ACTION) archived.add(leadId);
    else if (row.action === LEAD_UNARCHIVED_ACTION) archived.delete(leadId);
  }
  return archived;
}

/**
 * Loads all currently archived lead IDs for an org using the indexed ActivityLog table
 * (zero Prisma schema migration required).
 */
export async function getArchivedLeadIds(orgId: string, db: PrismaClient = defaultPrisma): Promise<Set<string>> {
  const rows = await db.activityLog.findMany({
    where: { orgId, action: { in: ARCHIVE_ACTIONS } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { action: true, createdAt: true, metadata: true },
    take: 5000,
  });
  return resolveArchivedLeadIds(rows);
}

export type LeadActivityItem = {
  action: string;
  at: string;
  detail: string;
};

function describeLeadActivity(action: string, meta: Record<string, unknown>): string {
  switch (action) {
    case "lead.intake.webhook":
      return "Arrived from website form";
    case "lead.created":
      return "Created manually";
    case "lead.deduped":
      return "Merged duplicate inquiry";
    case "lead.details.updated":
      return "Updated contact details";
    case "lead.stage.updated": {
      const stage = typeof meta.stage === "string" ? meta.stage.replaceAll("_", " ") : "";
      return stage ? `Moved to ${stage}` : "Stage updated";
    }
    case LEAD_CONTACTED_ACTION: {
      const channel = typeof meta.channel === "string" ? meta.channel : "contact";
      return `Reached out via ${channel}`;
    }
    case "lead.converted_to_job":
      return "Converted to Job";
    case "lead.linked_to_existing_job":
      return "Linked to existing Job";
    case LEAD_ARCHIVED_ACTION:
      return "Archived";
    case LEAD_UNARCHIVED_ACTION:
      return "Unarchived";
    default:
      return action;
  }
}

export async function getLeadActivitySummary(
  orgId: string,
  leadIds: readonly string[],
  db: PrismaClient = defaultPrisma,
): Promise<{
  historyByLeadId: Map<string, LeadActivityItem[]>;
  lastContactByLeadId: Map<string, { at: string; channel: string }>;
}> {
  const historyByLeadId = new Map<string, LeadActivityItem[]>();
  const lastContactByLeadId = new Map<string, { at: string; channel: string }>();
  if (!leadIds.length) return { historyByLeadId, lastContactByLeadId };

  const allowed = new Set(leadIds);
  const rows = await db.activityLog.findMany({
    where: { orgId, action: { in: LEAD_HISTORY_ACTIONS } },
    orderBy: { createdAt: "desc" },
    select: { action: true, createdAt: true, metadata: true },
    take: 1500,
  });

  for (const row of rows) {
    const meta =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : null;
    const leadId = typeof meta?.leadId === "string" ? meta.leadId : "";
    if (!leadId || !allowed.has(leadId)) continue;

    const list = historyByLeadId.get(leadId) ?? [];
    if (list.length < 10) {
      list.push({
        action: row.action,
        at: row.createdAt.toISOString(),
        detail: describeLeadActivity(row.action, meta ?? {}),
      });
      historyByLeadId.set(leadId, list);
    }

    if (row.action === LEAD_CONTACTED_ACTION && !lastContactByLeadId.has(leadId)) {
      lastContactByLeadId.set(leadId, {
        at: row.createdAt.toISOString(),
        channel: typeof meta?.channel === "string" ? meta.channel : "outreach",
      });
    }
  }

  return { historyByLeadId, lastContactByLeadId };
}

export type LeadAttribution = {
  badge: string;
  tone: "teal" | "blue" | "amber" | "violet" | "slate";
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  landingPath: string | null;
  submissionPage: string | null;
  referrer: string | null;
  trafficSource: string | null;
  timeline: string | null;
  cityZip: string | null;
  clickId: string | null;
  joistTotal: number | null;
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function deriveLeadAttribution(lead: {
  source: string;
  externalRef?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  landingPath?: string | null;
  rawPayload?: unknown;
}): LeadAttribution {
  const raw =
    lead.rawPayload && typeof lead.rawPayload === "object" && !Array.isArray(lead.rawPayload)
      ? (lead.rawPayload as Record<string, unknown>)
      : {};

  const utmSource = str(lead.utmSource) ?? str(raw.utm_source);
  const utmMedium = str(lead.utmMedium) ?? str(raw.utm_medium);
  const utmCampaign = str(lead.utmCampaign) ?? str(raw.utm_campaign);
  const landingPath = str(lead.landingPath) ?? str(raw.landing_path);
  const submissionPage = str(raw.submission_page) ?? str(raw.submissionPage);
  const referrer = str(raw.referrer);
  const trafficSource = str(raw.traffic_source) ?? str(raw.trafficSource);
  const timeline = str(raw.timeline);
  const city = str(raw.city);
  const zip = str(raw.zip);
  const cityZip = [city, zip].filter(Boolean).join(" ") || null;
  const gclid = str(raw.gclid);
  const fbclid = str(raw.fbclid);
  const clickId = gclid ? `gclid` : fbclid ? `fbclid` : null;

  let joistTotal: number | null = null;
  const candidateTotal = raw.joistContractTotal ?? raw.contractTotal ?? raw.total;
  if (typeof candidateTotal === "number" && Number.isFinite(candidateTotal) && candidateTotal > 0) {
    joistTotal = candidateTotal;
  } else if (typeof candidateTotal === "string") {
    const cleaned = Number(candidateTotal.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(cleaned) && cleaned > 0) joistTotal = cleaned;
  }

  let badge = lead.source.replaceAll("_", " ");
  let tone: LeadAttribution["tone"] = "slate";

  if ((lead.externalRef ?? "").toLowerCase().startsWith("joist:") || raw.joistImport === true) {
    badge = joistTotal ? `Joist · $${Math.round(joistTotal).toLocaleString("en-US")}` : "Joist Import";
    tone = "violet";
  } else if (gclid || /google.*cpc|google.*ads|adwords/i.test(`${utmSource ?? ""} ${utmMedium ?? ""} ${trafficSource ?? ""}`)) {
    badge = "Google Ads";
    tone = "amber";
  } else if (fbclid || /facebook|meta|instagram|fb/i.test(`${utmSource ?? ""} ${trafficSource ?? ""}`)) {
    badge = utmCampaign ? `Meta · ${utmCampaign.slice(0, 20)}` : "Facebook / Meta";
    tone = "blue";
  } else if (utmCampaign?.startsWith("job-")) {
    badge = `Post · ${utmCampaign.slice(0, 22)}`;
    tone = "teal";
  } else if (/google/i.test(`${utmSource ?? ""} ${trafficSource ?? ""} ${referrer ?? ""}`)) {
    badge = "Google Organic";
    tone = "teal";
  } else if (lead.source === "WEBSITE_FORM") {
    badge = landingPath && landingPath !== "/" ? `Website · ${landingPath.slice(0, 24)}` : "Website Form";
    tone = "teal";
  } else if (lead.source === "REFERRAL") {
    badge = "Referral";
    tone = "teal";
  } else if (lead.source === "PHONE_CALL") {
    badge = "Phone Call";
    tone = "blue";
  } else if (lead.source === "TEXT") {
    badge = "Text";
    tone = "blue";
  }

  return {
    badge,
    tone,
    utmSource,
    utmMedium,
    utmCampaign,
    landingPath,
    submissionPage,
    referrer,
    trafficSource,
    timeline,
    cityZip,
    clickId,
    joistTotal,
  };
}
