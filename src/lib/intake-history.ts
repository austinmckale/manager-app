import { prisma } from "@/lib/prisma";
import { resolveUploadInvite, PHOTO_RECEIVED } from "@/lib/field-intake";
import { AUDIO_RECEIVED } from "@/lib/intake-audio";
import { INTAKE_PACK, packSchema } from "@/lib/intake-delivery";
import { z } from "zod";
import type { FileAsset } from "@prisma/client";

type HistoryPhoto = { id: string; fileName: string; storageKey: string; mimeType: string | null; stage: FileAsset["stage"]; tags: string[] };
type HistoryRecord = { id: string; action: string; createdAt: Date; metadata: unknown };

function buildBatches(records: HistoryRecord[], photos: HistoryPhoto[]) {
  const batches = new Map<string, { id: string; createdAt: string; location: string; note: string; transcript: string; voiceId: string | null; voicePending: boolean; voiceFailed: boolean; packId: string | null; ready: boolean; photos: HistoryPhoto[] }>();
  for (const record of records) {
    const meta = record.metadata as { submissionId?: string; location?: string; description?: string; transcript?: string; status?: string } | null;
    if (!meta?.submissionId || !z.string().uuid().safeParse(meta.submissionId).success) continue;
    let batch = batches.get(meta.submissionId);
    if (!batch) { batch = { id: meta.submissionId, createdAt: record.createdAt.toISOString(), location: "", note: "", transcript: "", voiceId: null, voicePending: false, voiceFailed: false, packId: null, ready: false, photos: [] }; batches.set(batch.id, batch); }
    if (record.action === PHOTO_RECEIVED) { batch.location = meta.location || batch.location; batch.note = meta.description || batch.note; }
    if (record.action === AUDIO_RECEIVED) { batch.voiceId = record.id; batch.voiceFailed = meta.status === "failed"; batch.voicePending = meta.status !== "transcribed"; batch.transcript = meta.transcript || ""; }
    if (record.action === INTAKE_PACK) { const pack = packSchema.safeParse(record.metadata); if (pack.success) { batch.packId = record.id; batch.ready = pack.data.ownerApproved && !pack.data.isTest && new Date(pack.data.deliverAt) <= new Date(); } }
  }
  for (const batch of batches.values()) batch.photos = photos.filter((photo) => photo.tags.includes(`submission:${batch.id}`));
  return [...batches.values()].reverse();
}

export async function intakeHistory(token: string) {
  const invite = await resolveUploadInvite(token);
  if (!invite) return null;
  const [records, photos] = await Promise.all([
    prisma.activityLog.findMany({ where: { orgId: invite.orgId, action: { in: [PHOTO_RECEIVED, AUDIO_RECEIVED, INTAKE_PACK] }, metadata: { path: ["inviteId"], equals: invite.id } }, orderBy: { createdAt: "asc" }, take: 1000 }),
    prisma.fileAsset.findMany({ where: { job: { orgId: invite.orgId }, type: "PHOTO", tags: { has: `intake:${invite.id}` } }, select: { id: true, fileName: true, storageKey: true, mimeType: true, stage: true, tags: true }, take: 300 }),
  ]);
  return buildBatches(records, photos);
}

export async function recentIntakeLocations(scope: { orgId: string; jobId: string; historyInviteIds: string[] }) {
  const inviteIds = [...new Set(scope.historyInviteIds.filter((id) => z.string().uuid().safeParse(id).success))];
  if (!inviteIds.length) return [];

  const rows = await prisma.activityLog.findMany({
    where: {
      orgId: scope.orgId,
      jobId: scope.jobId,
      action: PHOTO_RECEIVED,
      OR: inviteIds.map((id) => ({ metadata: { path: ["inviteId"], equals: id } })),
    },
    select: { metadata: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 120,
  });

  const allowed = new Set(inviteIds);
  const recent = new Map<string, string>();
  for (const row of rows) {
    const meta = row.metadata as { inviteId?: string; location?: unknown } | null;
    if (!meta?.inviteId || !allowed.has(meta.inviteId) || typeof meta.location !== "string") continue;
    const location = meta.location.trim();
    if (!location || location.length > 150) continue;
    const key = location.toLowerCase().replace(/\s+/g, " ");
    if (!recent.has(key)) recent.set(key, location);
    if (recent.size === 6) break;
  }
  return [...recent.values()];
}

export async function intakeHistoryForInvites(scope: { orgId: string; jobId: string; historyInviteIds: string[] }, submissionId?: string) {
  const inviteIds = [...new Set(scope.historyInviteIds.filter((id) => z.string().uuid().safeParse(id).success))];
  if (!inviteIds.length || (submissionId !== undefined && !z.string().uuid().safeParse(submissionId).success)) return [];
  const allowed = new Set(inviteIds);
  const [records, photos] = await Promise.all([
    prisma.activityLog.findMany({ where: { orgId: scope.orgId, jobId: scope.jobId, action: { in: [PHOTO_RECEIVED, AUDIO_RECEIVED, INTAKE_PACK] }, ...(submissionId ? { metadata: { path: ["submissionId"], equals: submissionId } } : {}) }, orderBy: { createdAt: "asc" }, take: 1000 }),
    prisma.fileAsset.findMany({ where: { jobId: scope.jobId, job: { orgId: scope.orgId }, type: "PHOTO", OR: inviteIds.map((id) => ({ tags: { has: `intake:${id}` } })), ...(submissionId ? { tags: { has: `submission:${submissionId}` } } : {}) }, select: { id: true, fileName: true, storageKey: true, mimeType: true, stage: true, tags: true }, take: 300 }),
  ]);
  const owned = records.filter((record) => {
    const inviteId = (record.metadata as { inviteId?: string } | null)?.inviteId;
    return Boolean(inviteId && allowed.has(inviteId));
  });
  return buildBatches(owned, photos.filter((photo) => inviteIds.some((id) => photo.tags.includes(`intake:${id}`))));
}

export type PendingAfterJob = {
  location: string;
  beforeCount: number;
  submissionId: string;
  createdAt: string;
};

export async function pendingAfterJobs(scope: { orgId: string; jobId: string; historyInviteIds: string[] }): Promise<PendingAfterJob[]> {
  const batches = await intakeHistoryForInvites(scope);
  const cutoff = Date.now() - 45 * 24 * 60 * 60 * 1000;
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
  const hasAfter = new Set<string>();

  for (const batch of batches) {
    const key = normalize(batch.location);
    if (!key) continue;
    if (batch.photos.some((photo) => photo.stage === "AFTER")) {
      hasAfter.add(key);
    }
  }

  const pending = new Map<string, PendingAfterJob>();
  for (const batch of batches) {
    const location = batch.location.trim();
    const key = normalize(location);
    if (!key || hasAfter.has(key)) continue;
    const createdMs = Date.parse(batch.createdAt);
    if (Number.isFinite(createdMs) && createdMs < cutoff) continue;
    const beforeCount = batch.photos.filter((photo) => photo.stage === "BEFORE").length;
    if (!beforeCount) continue;
    const existing = pending.get(key);
    if (!existing) {
      pending.set(key, { location, beforeCount, submissionId: batch.id, createdAt: batch.createdAt });
    } else {
      existing.beforeCount += beforeCount;
    }
    if (pending.size >= 4) break;
  }

  return [...pending.values()];
}
