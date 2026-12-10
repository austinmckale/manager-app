"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState } from "react";
import { openDB } from "idb";
import Link from "next/link";
import { ArrowLeftRight, Camera, CheckCircle2, Clock, FolderOpen, ImagePlus, MoreHorizontal, Plus, X } from "lucide-react";
import { preparePhoto } from "@/lib/client/prepare-photo";
import { CrewInstallHelp } from "@/components/crew-install-help";
import { CrewVoiceRecorder, type CrewVoiceNote } from "@/components/crew-voice-note";
import type { PhotoStage } from "@/lib/portal-submission";
import { countPhotoStages } from "@/lib/photo-stage";

type Photo = { id: string; fileName: string; dataUrl: string; stage?: PhotoStage };
type Draft = {
  submissionId: string;
  location: string;
  description: string;
  stage: PhotoStage;
  photos: Photo[];
  voice?: CrewVoiceNote | null;
  photosSent?: number;
  voiceSent?: boolean;
};

type PendingAfterItem = {
  location: string;
  beforeCount: number;
  submissionId: string;
};

const MAX_BATCH_PHOTOS = 25;
const PREVIEW_PENDING_AFTER: PendingAfterItem[] = [
  { location: "Stockertown Bathroom", beforeCount: 4, submissionId: "preview-stockertown" },
  { location: "Reading Pavilion", beforeCount: 2, submissionId: "preview-reading" },
];
const PREVIEW_RECENT_JOBS = ["Stockertown Bathroom", "Reading Pavilion", "Wyomissing Porch"];

const emptyDraft = (): Draft => ({
  submissionId: crypto.randomUUID(),
  location: "",
  description: "",
  stage: "",
  photos: [],
});

let connection: ReturnType<typeof openDB> | undefined;
const database = () =>
  (connection ??= openDB("rhi-crew-photo-drafts", 1, {
    upgrade(db) {
      db.createObjectStore("drafts");
    },
  }));

async function dataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function CrewPhotoIntake({
  token,
  preview = false,
  packs = [],
  jobsHref,
  reportsHref,
  packBase,
  draftKey,
  recentJobs = [],
  pendingAfter = [],
  initialJob = "",
  initialStage = "",
  showReports = true,
  showAccountSwitch = false,
}: {
  token: string;
  preview?: boolean;
  packs?: { id: string; name: string }[];
  jobsHref?: string;
  reportsHref?: string;
  packBase?: string;
  draftKey?: string;
  recentJobs?: string[];
  pendingAfter?: PendingAfterItem[];
  initialJob?: string;
  initialStage?: PhotoStage;
  showReports?: boolean;
  showAccountSwitch?: boolean;
}) {
  const key = draftKey || token.split(".")[0];
  const [draft, setDraft] = useState<Draft>({ submissionId: "", location: "", description: "", stage: "", photos: [] });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showDuringBucket, setShowDuringBucket] = useState(false);
  const [highlightedStage, setHighlightedStage] = useState<PhotoStage>(initialStage);
  const [blankNudgeOpen, setBlankNudgeOpen] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ sent: number; total: number } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [receiptId, setReceiptId] = useState<string | null>(null);

  const beforeFileInput = useRef<HTMLInputElement>(null);
  const beforeCameraInput = useRef<HTMLInputElement>(null);
  const afterFileInput = useRef<HTMLInputElement>(null);
  const afterCameraInput = useRef<HTMLInputElement>(null);
  const duringFileInput = useRef<HTMLInputElement>(null);
  const afterSectionRef = useRef<HTMLElement>(null);
  const detailsSectionRef = useRef<HTMLElement>(null);
  const locationInputRef = useRef<HTMLInputElement>(null);

  const draftRef = useRef(draft);
  const storageAvailable = useRef(true);
  const writes = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void database()
      .then(async (db) => {
        const saved = (await db.get("drafts", key)) as Draft | undefined;
        if (!active) return;
        let next = saved ?? emptyDraft();
        if (initialJob && !next.photos.length && !(next.photosSent ?? 0)) {
          next = { ...next, location: initialJob, stage: initialStage || next.stage };
        }
        draftRef.current = next;
        setDraft(next);
        if (next.photos.some((photo) => photo.stage === "DURING")) setShowDuringBucket(true);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        storageAvailable.current = false;
        const next = initialJob ? { ...emptyDraft(), location: initialJob, stage: initialStage } : emptyDraft();
        draftRef.current = next;
        setDraft(next);
        setLoaded(true);
        setError("Device storage is unavailable. Keep your original photos and keep this screen open until sending finishes.");
      });
    return () => {
      active = false;
    };
  }, [initialJob, initialStage, key]);

  async function save(next: Draft) {
    draftRef.current = next;
    setDraft(next);
    if (storageAvailable.current) {
      const write = writes.current
        .catch(() => undefined)
        .then(async () => {
          const db = await database();
          await db.put("drafts", next, key);
        });
      writes.current = write;
      await write;
    }
  }

  function edit(changes: Partial<Draft>) {
    void save({ ...draftRef.current, ...changes }).catch(() =>
      setError("Could not save this draft on your device. Keep the screen open and keep your originals."),
    );
  }

  async function add(files: FileList | null, targetStage: PhotoStage) {
    if (!files?.length || busy || !loaded) return;
    if ((draftRef.current.photosSent ?? 0) + draftRef.current.photos.length + files.length > MAX_BATCH_PHOTOS) {
      setError(`Send up to ${MAX_BATCH_PHOTOS} photos at a time, then add another batch.`);
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    setReceiptId(null);
    setBlankNudgeOpen(false);
    if (targetStage === "DURING") setShowDuringBucket(true);
    const failed: string[] = [];
    try {
      for (const original of Array.from(files)) {
        try {
          setMessage(`Preparing ${original.name}…`);
          const photo = await preparePhoto(original);
          const encoded = await dataUrl(photo);
          await save({
            ...draftRef.current,
            photos: [...draftRef.current.photos, { id: crypto.randomUUID(), fileName: photo.name, dataUrl: encoded, stage: targetStage }],
          });
        } catch {
          failed.push(original.name);
        }
      }
      setMessage("");
      if (failed.length) {
        setError(`Could not prepare: ${failed.join(", ")}. Keep the originals and try another photo or JPG format.`);
      }
    } finally {
      setBusy(false);
    }
  }

  function switchPhotoStage(photoId: string, nextStage: PhotoStage) {
    if (nextStage === "DURING") setShowDuringBucket(true);
    edit({
      photos: draftRef.current.photos.map((item) => (item.id === photoId ? { ...item, stage: nextStage } : item)),
    });
  }

  async function send(skipContextCheck = false) {
    if (busy || recordingVoice || (!draft.photos.length && !draft.photosSent)) return;
    if (preview) {
      setError("Preview mode — your live portal link sends straight to Marketing.");
      return;
    }
    const hasContext = Boolean(draft.location.trim() || draft.description.trim() || draft.voice || draft.voiceSent);
    if (!skipContextCheck && !hasContext && !(draft.photosSent ?? 0)) {
      setBlankNudgeOpen(true);
      return;
    }

    setBlankNudgeOpen(false);
    setBusy(true);
    setError("");
    const batch = draftRef.current;
    const total = (batch.photosSent ?? 0) + batch.photos.length;
    let successful = batch.photosSent ?? 0;
    let voiceError = "";
    setUploadProgress({ sent: successful, total });

    try {
      if ((batch.photos.length || batch.voice) && !navigator.onLine) {
        throw new Error("You’re offline. Your photos stay saved on this device — tap Send when back on signal.");
      }
      if (batch.voice) {
        try {
          setMessage("Sending voice note…");
          const response = await fetch("/api/field-intake/audio", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, ...batch.voice, submissionId: batch.submissionId }),
            signal: AbortSignal.timeout(45000),
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.ok) throw new Error(result.error || "Voice note could not be sent.");
          await save({ ...draftRef.current, voice: null, voiceSent: true });
        } catch {
          voiceError = draftRef.current.voice
            ? "Voice note stayed saved on your phone. Tap Send to retry it."
            : "Voice note arrived, but device draft storage failed to update.";
        }
      }
      for (const photo of batch.photos) {
        setMessage(`Sending ${successful + 1} of ${total} · Keep screen open`);
        setUploadProgress({ sent: successful, total });
        const response = await fetch("/api/field-intake", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            id: photo.id,
            submissionId: batch.submissionId,
            location: batch.location,
            description: batch.description,
            stage: photo.stage || null,
            fileName: photo.fileName,
            dataUrl: photo.dataUrl,
          }),
          signal: AbortSignal.timeout(45000),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || "Photo failed to send. Tap Send to resume.");
        successful += 1;
        setUploadProgress({ sent: successful, total });
        await save({
          ...draftRef.current,
          photosSent: successful,
          photos: draftRef.current.photos.filter((item) => item.id !== photo.id),
        });
      }
      if (draftRef.current.voice) {
        setMessage(`${successful} of ${total} photos sent. Retry voice note below.`);
      } else {
        const voiceSent = draftRef.current.voiceSent;
        setReceiptId(batch.submissionId);
        await save(emptyDraft());
        setHighlightedStage("");
        setMessage(`${total} photo${total === 1 ? "" : "s"}${voiceSent ? " + voice note" : ""} received.`);
      }
      if (voiceError) setError(voiceError);
    } catch (failure) {
      const problem = failure instanceof Error ? failure.message : "Sending paused. Tap Send to resume.";
      setError([problem, voiceError].filter(Boolean).join(" "));
      setMessage(successful ? `${successful} of ${total} sent before pause.` : "");
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  }

  function handleSelectPendingAfter(item: PendingAfterItem) {
    edit({ location: item.location });
    setHighlightedStage("AFTER");
    setBlankNudgeOpen(false);
    setReceiptId(null);
    afterSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const canSend = draft.photos.length > 0 || Boolean(draft.photosSent);
  const receivedId = draft.photosSent ? draft.submissionId : receiptId;
  const historyHref = preview ? "/send-photos/preview/jobs" : (jobsHref ?? `/send-photos/${encodeURIComponent(token)}/jobs`);
  const effectivePendingAfter = pendingAfter.length ? pendingAfter : preview ? PREVIEW_PENDING_AFTER : [];
  const effectiveRecentJobs = recentJobs.length ? recentJobs : preview ? PREVIEW_RECENT_JOBS : [];

  const beforePhotos = draft.photos.filter((photo) => photo.stage === "BEFORE");
  const afterPhotos = draft.photos.filter((photo) => photo.stage === "AFTER");
  const duringPhotos = draft.photos.filter((photo) => photo.stage === "DURING");
  const untaggedPhotos = draft.photos.filter((photo) => !photo.stage);

  const counts = countPhotoStages(draft.photos.map((photo) => ({ stage: photo.stage || null })));
  const summaryParts = [
    counts.before ? `${counts.before} Before` : "",
    counts.during ? `${counts.during} Progress` : "",
    counts.after ? `${counts.after} After` : "",
    counts.untagged ? `${counts.untagged} Untagged` : "",
  ].filter(Boolean);

  const sendLabel = busy
    ? uploadProgress
      ? `Sending ${Math.min(uploadProgress.sent + 1, uploadProgress.total)} of ${uploadProgress.total}…`
      : "Working…"
    : !draft.photos.length && draft.photosSent
      ? draft.voice
        ? "Retry voice note"
        : "Finish upload"
      : canSend
        ? `Send ${draft.photos.length} photo${draft.photos.length === 1 ? "" : "s"}${draft.voice ? " + voice note" : ""}`
        : "Add photos above to send";

  return (
    <div className="min-h-dvh w-full bg-[#f5f2eb] text-stone-900">
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pb-6 pt-4">
        <header className="relative flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#b4411b] text-xs font-bold tracking-tight text-white shadow-xs">
              RHI
            </span>
            <div>
              <h1 className="text-base font-semibold leading-tight text-stone-900">Job Upload</h1>
              {preview ? <p className="text-[11px] font-medium text-amber-800">Preview mode</p> : null}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={historyHref}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-sm font-medium text-stone-800 shadow-[0_1px_2px_rgba(24,24,27,0.04)] hover:bg-stone-50"
            >
              <FolderOpen className="h-4 w-4 text-stone-500" />
              <span>Uploads</span>
            </Link>
            <button
              type="button"
              aria-label="More options"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-700 shadow-[0_1px_2px_rgba(24,24,27,0.04)] hover:bg-stone-50"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
          {menuOpen ? (
            <div className="absolute right-0 top-12 z-30 w-56 rounded-2xl border border-stone-200 bg-white p-1.5 shadow-lg">
              <CrewInstallHelp compact />
              {showReports ? (
                <Link
                  href={reportsHref ?? `/send-photos/${encodeURIComponent(token)}/reports`}
                  className="flex w-full items-center rounded-lg px-3 py-2 text-sm font-medium text-stone-800 hover:bg-stone-100"
                >
                  Reports
                </Link>
              ) : null}
              {showAccountSwitch ? (
                <form method="post" action="/auth/signout">
                  <button
                    type="submit"
                    className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium text-stone-700 hover:bg-stone-100"
                  >
                    Switch account
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}
        </header>

        <div className="mt-3 flex-1 space-y-3">
          {packs.length ? (
            <section className="rounded-2xl border border-stone-200 bg-white p-3.5">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Ready to post</h2>
              <div className="mt-2 space-y-1.5">
                {packs.map((pack) => (
                  <Link
                    key={pack.id}
                    href={`${packBase ?? `/send-photos/${encodeURIComponent(token)}/packs`}/${pack.id}`}
                    className="block rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm font-semibold text-stone-900"
                  >
                    {pack.name} →
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {effectivePendingAfter.length ? (
            <section className="rounded-2xl border border-amber-200/80 bg-amber-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-950">
                <Clock className="h-3.5 w-3.5 text-amber-700" />
                <span>Waiting on After photos</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {effectivePendingAfter.map((item) => {
                  const selected = draft.location.trim().toLowerCase() === item.location.toLowerCase();
                  return (
                    <button
                      key={item.submissionId}
                      type="button"
                      disabled={!loaded || busy || Boolean(draft.photosSent)}
                      onClick={() => handleSelectPendingAfter(item)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        selected
                          ? "border-emerald-600 bg-emerald-50 text-emerald-950"
                          : "border-amber-300 bg-white text-stone-900 hover:bg-amber-100/60"
                      }`}
                    >
                      <span>{item.location}</span>
                      <span className="text-amber-800">{item.beforeCount} Before</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {receivedId && !preview ? (
            <section className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-950">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                <span>{message || "Photos received"}</span>
              </div>
              <Link href={`${historyHref}/${receivedId}`} className="shrink-0 text-xs font-semibold text-emerald-900 underline underline-offset-4">
                View receipt →
              </Link>
            </section>
          ) : null}

          <section className="rounded-2xl border border-stone-200/90 bg-white p-3.5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-950">
                  Before
                </span>
                <span className="text-xs text-stone-500">Before work starts</span>
              </div>
              {beforePhotos.length ? <span className="text-xs font-semibold text-stone-700">{beforePhotos.length} added</span> : null}
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!loaded || busy}
                onClick={() => beforeFileInput.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 text-sm font-semibold text-stone-900 hover:bg-stone-100 disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4 text-amber-700" />
                <span>Add Before</span>
              </button>
              <button
                type="button"
                disabled={!loaded || busy}
                onClick={() => beforeCameraInput.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50"
              >
                <Camera className="h-4 w-4 text-stone-600" />
                <span>Camera</span>
              </button>
            </div>
            <input
              aria-label="Choose Before photos"
              ref={beforeFileInput}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void add(e.target.files, "BEFORE").catch(() => setError("Could not prepare photos. Keep your originals and retry."));
                e.currentTarget.value = "";
              }}
            />
            <input
              aria-label="Take a Before photo"
              ref={beforeCameraInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void add(e.target.files, "BEFORE").catch(() => setError("Could not prepare this photo. Keep the original and retry."));
                e.currentTarget.value = "";
              }}
            />
            {beforePhotos.length ? (
              <ul className="mt-3 grid grid-cols-3 gap-2">
                {beforePhotos.map((photo) => (
                  <li key={photo.id} className="relative min-w-0">
                    <img src={photo.dataUrl} alt={photo.fileName} className="aspect-square w-full rounded-xl object-cover" />
                    <button
                      type="button"
                      aria-label={`Remove ${photo.fileName}`}
                      disabled={busy}
                      onClick={() => edit({ photos: draftRef.current.photos.filter((item) => item.id !== photo.id) })}
                      className="absolute right-1 top-1 grid size-8 place-items-center rounded-full bg-white/95 text-stone-800 shadow"
                    >
                      <X className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => switchPhotoStage(photo.id, "AFTER")}
                      className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg border border-stone-200 bg-stone-50 py-1 text-[11px] font-medium text-stone-700"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>After</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section
            ref={afterSectionRef}
            className={`rounded-2xl border bg-white p-3.5 shadow-[0_1px_2px_rgba(24,24,27,0.04)] transition-colors ${
              highlightedStage === "AFTER" ? "border-emerald-500 ring-2 ring-emerald-500/15" : "border-stone-200/90"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-950">
                  After
                </span>
                <span className="text-xs text-stone-500">Finished result</span>
              </div>
              {afterPhotos.length ? <span className="text-xs font-semibold text-stone-700">{afterPhotos.length} added</span> : null}
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!loaded || busy}
                onClick={() => afterFileInput.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 text-sm font-semibold text-stone-900 hover:bg-stone-100 disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4 text-emerald-700" />
                <span>Add After</span>
              </button>
              <button
                type="button"
                disabled={!loaded || busy}
                onClick={() => afterCameraInput.current?.click()}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white px-3 text-sm font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50"
              >
                <Camera className="h-4 w-4 text-stone-600" />
                <span>Camera</span>
              </button>
            </div>
            <input
              aria-label="Choose After photos"
              ref={afterFileInput}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void add(e.target.files, "AFTER").catch(() => setError("Could not prepare photos. Keep your originals and retry."));
                e.currentTarget.value = "";
              }}
            />
            <input
              aria-label="Take an After photo"
              ref={afterCameraInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void add(e.target.files, "AFTER").catch(() => setError("Could not prepare this photo. Keep the original and retry."));
                e.currentTarget.value = "";
              }}
            />
            {afterPhotos.length ? (
              <ul className="mt-3 grid grid-cols-3 gap-2">
                {afterPhotos.map((photo) => (
                  <li key={photo.id} className="relative min-w-0">
                    <img src={photo.dataUrl} alt={photo.fileName} className="aspect-square w-full rounded-xl object-cover" />
                    <button
                      type="button"
                      aria-label={`Remove ${photo.fileName}`}
                      disabled={busy}
                      onClick={() => edit({ photos: draftRef.current.photos.filter((item) => item.id !== photo.id) })}
                      className="absolute right-1 top-1 grid size-8 place-items-center rounded-full bg-white/95 text-stone-800 shadow"
                    >
                      <X className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => switchPhotoStage(photo.id, "BEFORE")}
                      className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg border border-stone-200 bg-stone-50 py-1 text-[11px] font-medium text-stone-700"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      <span>Before</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {showDuringBucket || duringPhotos.length > 0 ? (
            <section className="rounded-2xl border border-stone-200/90 bg-white p-3.5 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center rounded-full border border-sky-300 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-950">
                  In progress
                </span>
                <button
                  type="button"
                  disabled={!loaded || busy}
                  onClick={() => duringFileInput.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add progress photos</span>
                </button>
              </div>
              {duringPhotos.length ? (
                <ul className="mt-3 grid grid-cols-3 gap-2">
                  {duringPhotos.map((photo) => (
                    <li key={photo.id} className="relative min-w-0">
                      <img src={photo.dataUrl} alt={photo.fileName} className="aspect-square w-full rounded-xl object-cover" />
                      <button
                        type="button"
                        aria-label={`Remove ${photo.fileName}`}
                        disabled={busy}
                        onClick={() => edit({ photos: draftRef.current.photos.filter((item) => item.id !== photo.id) })}
                        className="absolute right-1 top-1 grid size-8 place-items-center rounded-full bg-white/95 text-stone-800 shadow"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : (
            <button
              type="button"
              disabled={!loaded || busy}
              onClick={() => duringFileInput.current?.click()}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl py-1 text-xs font-medium text-stone-600 hover:text-stone-900"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add in-progress photos</span>
            </button>
          )}
          <input
            aria-label="Choose In-progress photos"
            ref={duringFileInput}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void add(e.target.files, "DURING").catch(() => setError("Could not prepare photos. Keep your originals and retry."));
              e.currentTarget.value = "";
            }}
          />

          {untaggedPhotos.length ? (
            <section className="rounded-2xl border border-stone-200 bg-white p-3.5">
              <p className="text-xs font-semibold text-stone-700">Saved photos · tap to mark Before or After</p>
              <ul className="mt-2 grid grid-cols-3 gap-2">
                {untaggedPhotos.map((photo) => (
                  <li key={photo.id} className="relative min-w-0">
                    <img src={photo.dataUrl} alt={photo.fileName} className="aspect-square w-full rounded-xl object-cover" />
                    <button
                      type="button"
                      aria-label={`Remove ${photo.fileName}`}
                      disabled={busy}
                      onClick={() => edit({ photos: draftRef.current.photos.filter((item) => item.id !== photo.id) })}
                      className="absolute right-1 top-1 grid size-8 place-items-center rounded-full bg-white/95 text-stone-800 shadow"
                    >
                      <X className="h-4 w-4" />
                    </button>
                    <div className="mt-1 grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => switchPhotoStage(photo.id, "BEFORE")}
                        className="rounded-md border border-amber-300 bg-amber-50 py-1 text-[11px] font-semibold text-amber-950"
                      >
                        Before
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => switchPhotoStage(photo.id, "AFTER")}
                        className="rounded-md border border-emerald-300 bg-emerald-50 py-1 text-[11px] font-semibold text-emerald-950"
                      >
                        After
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section ref={detailsSectionRef} className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
            <div>
              <label htmlFor="crew-job-location" className="block text-xs font-semibold uppercase tracking-wide text-stone-500">
                Job or town
              </label>
              {effectiveRecentJobs.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {effectiveRecentJobs.map((job) => {
                    const active = draft.location.trim().toLowerCase() === job.toLowerCase();
                    return (
                      <button
                        key={job}
                        type="button"
                        disabled={!loaded || busy || Boolean(draft.photosSent)}
                        onClick={() => edit({ location: active ? "" : job })}
                        className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? "border-stone-900 bg-stone-900 text-white"
                            : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
                        }`}
                      >
                        {job}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <input
                id="crew-job-location"
                ref={locationInputRef}
                disabled={!loaded || busy || Boolean(draft.photosSent)}
                value={draft.location}
                maxLength={150}
                onChange={(event) => edit({ location: event.target.value })}
                placeholder="Town or job (e.g. Stockertown)"
                className="mt-2 min-h-11 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 text-base text-stone-900 placeholder:text-stone-400 focus:border-stone-400 focus:bg-white focus:outline-none"
              />
            </div>

            <CrewVoiceRecorder
              value={draft.voice}
              disabled={!loaded || busy || Boolean(draft.voiceSent)}
              onRecordingChange={setRecordingVoice}
              onChange={(voice) =>
                void save({ ...draftRef.current, voice }).catch(() =>
                  setError("Could not save this recording. Keep this page open and try again."),
                )
              }
            >
              <label htmlFor="crew-job-notes" className="block text-xs font-semibold uppercase tracking-wide text-stone-500">
                Quick note (optional)
              </label>
              <textarea
                id="crew-job-notes"
                disabled={!loaded || busy || recordingVoice}
                value={draft.description}
                maxLength={2000}
                onChange={(e) => edit({ description: e.target.value })}
                placeholder="What did we do here? (e.g. LVP floors, new vanity, paint in Stockertown)"
                rows={2}
                className="mt-1.5 w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-base text-stone-900 placeholder:text-stone-400 focus:border-stone-400 focus:bg-white focus:outline-none disabled:opacity-50"
              />
            </CrewVoiceRecorder>
          </section>
        </div>

        <footer className="sticky bottom-0 z-20 -mx-4 mt-4 border-t border-stone-200/90 bg-[#f5f2eb]/95 px-4 pb-4 pt-3 backdrop-blur-sm">
          {error ? (
            <p role="alert" className="mb-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {error}
            </p>
          ) : null}

          {uploadProgress ? (
            <div className="mb-2.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                <div
                  className="h-full rounded-full bg-[#b4411b] transition-[width] duration-200"
                  style={{ width: `${Math.max(8, Math.round((uploadProgress.sent / Math.max(1, uploadProgress.total)) * 100))}%` }}
                />
              </div>
              <p role="status" aria-live="polite" className="mt-1 text-xs font-medium text-stone-700">
                {message}
              </p>
            </div>
          ) : message && !receivedId ? (
            <p role="status" aria-live="polite" className="mb-2 text-xs font-medium text-stone-700">
              {message}
            </p>
          ) : null}

          {blankNudgeOpen ? (
            <div className="mb-2.5 rounded-xl border border-amber-200 bg-white p-3 shadow-sm">
              <p className="text-xs font-semibold text-stone-900">Quick town or voice note before sending?</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBlankNudgeOpen(false);
                    detailsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                    locationInputRef.current?.focus();
                  }}
                  className="min-h-10 rounded-lg border border-stone-300 bg-white px-3 text-xs font-semibold text-stone-900"
                >
                  Add town / voice
                </button>
                <button
                  type="button"
                  onClick={() => void send(true)}
                  className="min-h-10 rounded-lg bg-[#b4411b] px-3 text-xs font-semibold text-white"
                >
                  Send anyway
                </button>
              </div>
            </div>
          ) : null}

          {summaryParts.length ? (
            <p className="mb-2 text-center text-xs font-medium text-stone-600">
              {summaryParts.join(" · ")}
              {draft.location.trim() ? ` · ${draft.location.trim()}` : ""}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => void send(false)}
            disabled={!loaded || busy || recordingVoice || !canSend}
            className={`min-h-13 w-full rounded-2xl px-4 py-3.5 text-base font-semibold transition-colors ${
              canSend && !busy && !recordingVoice
                ? "bg-[#b4411b] text-white shadow-sm hover:bg-[#9c3514]"
                : "bg-stone-200 text-stone-500"
            }`}
          >
            {sendLabel}
          </button>
        </footer>
      </main>
    </div>
  );
}
