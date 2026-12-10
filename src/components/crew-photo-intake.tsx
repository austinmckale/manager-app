"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState } from "react";
import { openDB } from "idb";
import { preparePhoto } from "@/lib/client/prepare-photo";
import { CrewInstallHelp } from "@/components/crew-install-help";
import Link from "next/link";
import { CrewVoiceRecorder, type CrewVoiceNote } from "@/components/crew-voice-note";

import { photoGroups, type PhotoStage } from "@/lib/portal-submission";
import { photoStageBadge } from "@/lib/photo-stage";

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
const emptyDraft = (): Draft => ({ submissionId: crypto.randomUUID(), location: "", description: "", stage: "", photos: [] });
let connection: ReturnType<typeof openDB> | undefined;
const database = () => connection ??= openDB("rhi-crew-photo-drafts", 1, { upgrade(db) { db.createObjectStore("drafts"); } });
async function dataUrl(file: File) {
  return new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
}

export function CrewPhotoIntake({ token, preview = false, packs = [], jobsHref, reportsHref, packBase, draftKey, recentJobs = [], showReports = true }: { token: string; preview?: boolean; packs?: { id: string; name: string }[]; jobsHref?: string; reportsHref?: string; packBase?: string; draftKey?: string; recentJobs?: string[]; showReports?: boolean }) {
  const key = draftKey || token.split(".")[0];
  const [draft, setDraft] = useState<Draft>({ submissionId: "", location: "", description: "", stage: "", photos: [] });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  const storageAvailable = useRef(true);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void database().then(async (db) => {
      const saved = await db.get("drafts", key) as Draft | undefined;
      if (active) { const next = saved ?? emptyDraft(); draftRef.current = next; setDraft(next); setLoaded(true); }
    }).catch(() => { if (active) { storageAvailable.current = false; const next = emptyDraft(); draftRef.current = next; setDraft(next); setLoaded(true); setError("Device storage is unavailable. Keep your original photos and keep this screen open until sending finishes."); } });
    return () => { active = false; };
  }, [key]);

  async function save(next: Draft) {
    draftRef.current = next;
    setDraft(next);
    if (storageAvailable.current) {
      const write = writes.current.catch(() => undefined).then(async () => { const db = await database(); await db.put("drafts", next, key); });
      writes.current = write;
      await write;
    }
  }
  function edit(changes: Partial<Draft>) {
    void save({ ...draftRef.current, ...changes }).catch(() => setError("Could not save this draft on your device. Keep the screen open and keep your originals."));
  }
  async function add(files: FileList | null) {
    if (!files?.length || busy || !loaded) return;
    if ((draftRef.current.photosSent ?? 0) + draftRef.current.photos.length + files.length > 12) { setError("Send up to 12 photos at a time, then add another batch."); return; }
    setBusy(true); setError(""); setReceiptId(null);
    const stage = draftRef.current.stage;
    const failed: string[] = [];
    try {
      for (const original of Array.from(files)) {
        try {
          setMessage(`Preparing ${original.name}…`);
          const photo = await preparePhoto(original);
          const encoded = await dataUrl(photo);
          await save({ ...draftRef.current, photos: [...draftRef.current.photos, { id: crypto.randomUUID(), fileName: photo.name, dataUrl: encoded, stage }] });
        } catch { failed.push(original.name); }
      }
      setMessage(`${draftRef.current.photos.length} photo${draftRef.current.photos.length === 1 ? "" : "s"} ready to send.`);
      if (failed.length) setError(`Could not prepare: ${failed.join(", ")}. Keep the originals and try another photo or JPG format.`);
    } finally { setBusy(false); }
  }
  async function send() {
    if (busy || recordingVoice || (!draft.photos.length && !draft.photosSent)) return;
    if (preview) { setError("This is the preview. Use Ryan’s live upload link to send real photos."); return; }
    setBusy(true);
    setError("");
    const batch = draftRef.current;
    const total = (batch.photosSent ?? 0) + batch.photos.length;
    let successful = batch.photosSent ?? 0;
    let voiceError = "";
    try {
      if ((batch.photos.length || batch.voice) && !navigator.onLine) throw new Error("You’re offline. Your draft stays on this device. Tap Send when you have a connection.");
      if (batch.voice) {
        try {
          setMessage("Sending your voice note…");
          const response = await fetch("/api/field-intake/audio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...batch.voice, submissionId: batch.submissionId }), signal: AbortSignal.timeout(45000) });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.ok) throw new Error(result.error || "Voice note could not be sent.");
          await save({ ...draftRef.current, voice: null, voiceSent: true });
        } catch {
          voiceError = draftRef.current.voice
            ? "The voice note is still saved on this device. Tap Send to retry it."
            : "Your voice note arrived, but the updated draft could not be saved on this device.";
        }
      }
      for (const photo of batch.photos) {
        setMessage(`${successful} of ${total} photos received. Sending the next photo…`);
        const response = await fetch("/api/field-intake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, id: photo.id, submissionId: batch.submissionId, location: batch.location, description: batch.description, stage: photo.stage || null, fileName: photo.fileName, dataUrl: photo.dataUrl }), signal: AbortSignal.timeout(45000) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || "The photo could not be sent. Please retry.");
        successful += 1;
        await save({ ...draftRef.current, photosSent: successful, photos: draftRef.current.photos.filter((item) => item.id !== photo.id) });
      }
      if (draftRef.current.voice) {
        setMessage(`${successful} of ${total} photos received. Your voice note still needs sending.`);
      } else {
        const voiceSent = draftRef.current.voiceSent;
        setReceiptId(batch.submissionId);
        await save(emptyDraft());
        setMessage(`${total} photo${total === 1 ? "" : "s"}${voiceSent ? " and your voice note" : ""} received for review.`);
      }
      if (voiceError) setError(voiceError);
    } catch (failure) {
      const problem = failure instanceof Error ? failure.message : "Sending stopped. Please retry.";
      setError([problem, voiceError].filter(Boolean).join(" "));
      setMessage(successful ? `${successful} of ${total} photos received.` : "Photos have not been sent yet.");
    } finally {
      setBusy(false);
    }
  }
  const canSend = draft.photos.length > 0 || Boolean(draft.photosSent);
  const receivedId = draft.photosSent ? draft.submissionId : receiptId;
  const historyHref = jobsHref ?? `/send-photos/${encodeURIComponent(token)}/jobs`;
  const pendingMessage = draft.photosSent ? `${draft.photosSent} received · ${draft.photos.length} remaining` : "";
  const allQueuedBefore = draft.photos.length > 0 && draft.photos.every((photo) => photo.stage === "BEFORE");
  const choosePhotoLabel = draft.stage === "BEFORE" ? "Choose Before photos" : draft.stage === "DURING" ? "Choose In-progress photos" : draft.stage === "AFTER" ? "Choose After photos" : "Choose photos";
  const takePhotoLabel = draft.stage === "BEFORE" ? "Take a Before photo" : draft.stage === "DURING" ? "Take an In-progress photo" : draft.stage === "AFTER" ? "Take an After photo" : "Take a photo";
  return <main className="mx-auto min-h-dvh max-w-lg bg-[#faf8f4] px-5 py-7 text-slate-900">
    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#b4411b]">RHI Pros</p>
    <h1 className="mt-3 text-3xl font-semibold tracking-tight">Send job photos.</h1>
    <p className="mt-2 text-sm text-slate-600">Choose photos or take new ones, then tap Send.</p>
    <CrewInstallHelp />
    {!preview ? <Link href={jobsHref ?? `/send-photos/${encodeURIComponent(token)}/jobs`} className="ml-5 mt-4 inline-block text-sm font-semibold text-[#b4411b] underline underline-offset-4">My uploads</Link> : <Link href="/send-photos/preview/jobs" className="ml-5 mt-4 inline-block text-sm font-semibold text-[#b4411b] underline underline-offset-4">My uploads</Link>}
    {showReports ? <Link href={reportsHref ?? `/send-photos/${encodeURIComponent(token)}/reports`} className="ml-5 mt-4 inline-block text-sm font-semibold text-[#b4411b] underline underline-offset-4">Reports</Link> : null}
    {packs.length ? <section className="mt-5 rounded-2xl border border-teal-200 bg-teal-50 p-4"><h2 className="font-semibold text-teal-900">Ready to post</h2><div className="mt-3 space-y-2">{packs.map((pack) => <Link key={pack.id} href={`${packBase ?? `/send-photos/${encodeURIComponent(token)}/packs`}/${pack.id}`} className="block rounded-xl bg-white px-3 py-3 text-sm font-semibold text-teal-900 underline">{pack.name} →</Link>)}</div></section> : null}
    {preview ? <p className="mt-4 rounded-xl bg-amber-100 p-3 text-sm text-amber-900">Preview only. Your live link will send photos straight to the marketing inbox.</p> : null}
    <fieldset id="photo-stage-picker" disabled={!loaded || busy} className="mt-5">
      <legend className="text-sm font-semibold text-slate-900">What kind of photos are you adding?</legend>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {photoGroups.map((group) => {
          const activeClass =
            group.value === "BEFORE"
              ? "peer-checked:border-amber-600 peer-checked:bg-amber-50 peer-checked:font-semibold peer-checked:text-amber-950"
              : group.value === "DURING"
                ? "peer-checked:border-sky-600 peer-checked:bg-sky-50 peer-checked:font-semibold peer-checked:text-sky-950"
                : group.value === "AFTER"
                  ? "peer-checked:border-emerald-600 peer-checked:bg-emerald-50 peer-checked:font-semibold peer-checked:text-emerald-950"
                  : "peer-checked:border-[#b4411b] peer-checked:bg-orange-50 peer-checked:font-semibold peer-checked:text-[#9c3514]";
          return (
            <label key={group.value} className="relative">
              <input
                className="peer sr-only"
                type="radio"
                name="new-photo-stage"
                checked={draft.stage === group.value}
                onChange={() => edit({ stage: group.value })}
              />
              <span className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-white px-2 text-center text-sm ${activeClass} peer-focus-visible:outline peer-focus-visible:outline-2 peer-disabled:opacity-50`}>
                {group.label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
    <div className="mt-3 grid grid-cols-2 gap-3">
      <button disabled={!loaded || busy} onClick={() => fileInput.current?.click()} className="rounded-2xl bg-[#b4411b] px-3 py-5 text-base font-semibold text-white disabled:opacity-50">{choosePhotoLabel}</button>
      <button disabled={!loaded || busy} onClick={() => cameraInput.current?.click()} className="rounded-2xl border-2 border-[#b4411b] bg-white px-3 py-5 text-base font-semibold text-[#b4411b] disabled:opacity-50">{takePhotoLabel}</button>
      <input aria-label="Choose photos from your phone" ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void add(e.target.files).catch(() => setError("Could not prepare the photos. Keep your originals and try again.")); e.currentTarget.value = ""; }} />
      <input aria-label="Take a job photo" ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void add(e.target.files).catch(() => setError("Could not prepare this photo. Keep the original and try again.")); e.currentTarget.value = ""; }} />
    </div>
    {photoGroups.map((group) => {
      const photos = draft.photos.filter((photo) => (photo.stage ?? "") === group.value);
      if (!photos.length) return null;
      const groupBadge = photoStageBadge(group.value || null);
      return (
        <section key={group.value} className="mt-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${groupBadge.pillClass}`}>{group.label} · {photos.length}</span>
          </h2>
          <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {photos.map((photo) => (
              <li key={photo.id} className="relative min-w-0">
                <img src={photo.dataUrl} alt={photo.fileName} className="aspect-square w-full rounded-xl object-cover" />
                <button
                  type="button"
                  aria-label={`Remove ${photo.fileName}`}
                  disabled={busy}
                  onClick={() => edit({ photos: draftRef.current.photos.filter((item) => item.id !== photo.id) })}
                  className="absolute right-1 top-1 grid size-11 place-items-center rounded-full bg-white/95 shadow"
                >
                  <span aria-hidden="true">×</span>
                </button>
                <select
                  aria-label={`Stage for ${photo.fileName}`}
                  disabled={busy}
                  value={photo.stage ?? ""}
                  onChange={(event) => {
                    const stage = photoGroups.find((option) => option.value === event.target.value)?.value ?? "";
                    edit({ photos: draftRef.current.photos.map((item) => item.id === photo.id ? { ...item, stage } : item) });
                  }}
                  className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-base"
                >
                  {photoGroups.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </section>
      );
    })}
    {allQueuedBefore ? (
      <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        All queued photos are labeled Before — you can send now and add After photos when the job is finished.
      </p>
    ) : null}
    <button onClick={() => void send()} disabled={!loaded || busy || recordingVoice || !canSend} className="mt-6 w-full rounded-2xl bg-[#b4411b] px-4 py-4 text-lg font-semibold text-white disabled:opacity-40">{busy ? "Please wait…" : !draft.photos.length && draft.photosSent ? (draft.voice ? "Retry voice note" : "Finish upload") : `Send${draft.photos.length ? ` ${draft.photos.length} photo${draft.photos.length === 1 ? "" : "s"}` : " photos"}${draft.voice ? " + voice note" : ""}`}</button>
    <p role="status" aria-live="polite" className="mt-4 text-sm font-medium text-teal-800">{message || pendingMessage || (loaded ? "Ready when you are." : "Opening your saved draft…")}</p>
    {receivedId && !preview ? (
      <Link href={`${historyHref}/${receivedId}`} className="mt-2 inline-block rounded-xl bg-teal-50 p-3 text-sm font-semibold text-teal-900 underline underline-offset-4">
        View photos received
      </Link>
    ) : null}
    {error ? <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
    <details className="mt-4 rounded-xl border border-slate-200 bg-white px-3 pb-2">
      <summary className="cursor-pointer py-3 text-sm font-medium">Add a job name, note, or voice recording</summary>
    <section className="mt-3">
      {recentJobs.length > 0 ? (
        <label className="mb-3 block text-sm font-medium">
          Recent jobs
          <select
            disabled={!loaded || busy || Boolean(draft.photosSent)}
            value={recentJobs.includes(draft.location) ? draft.location : ""}
            onChange={(event) => edit({ location: event.target.value })}
            className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
          >
            <option value="">Choose a recent job or enter one below</option>
            {recentJobs.map((job) => <option key={job} value={job}>{job}</option>)}
          </select>
        </label>
      ) : null}
      <label className="block text-sm font-medium">
        Job name or town <span className="font-normal text-slate-500">(optional)</span>
        <input
          disabled={!loaded || busy || Boolean(draft.photosSent)}
          value={draft.location}
          maxLength={150}
          onChange={(event) => edit({ location: event.target.value })}
          placeholder="Example: Pavilion in Reading"
          className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
        />
      </label>
    </section>
    <CrewVoiceRecorder value={draft.voice} disabled={!loaded || busy || Boolean(draft.voiceSent)} onRecordingChange={setRecordingVoice} onChange={(voice) => void save({ ...draftRef.current, voice }).catch(() => setError("Could not save this recording. Keep this page open and try again."))}>
      <label htmlFor="crew-job-notes" className="mt-4 block text-sm font-medium">Job notes — talk or type <span className="font-normal text-slate-500">(optional)</span></label>
      <p id="crew-job-notes-help" className="mt-1 text-sm text-slate-600">Tap this box, then the microphone on your iPhone’s keyboard. Your words appear here so you can edit them before sending. Stop any voice recording first.</p>
      <textarea id="crew-job-notes" aria-describedby="crew-job-notes-help" disabled={!loaded || busy || recordingVoice} value={draft.description} maxLength={2000} onChange={(e) => edit({ description: e.target.value })} placeholder="Example: Finished a pavilion in Reading. Wood ceiling and recessed lights. Fix any names or details here." rows={5} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base disabled:opacity-50" />
      <p className="mt-1 text-xs text-slate-500">Saved with your photos. You can come back and edit before sending.</p>
    </CrewVoiceRecorder>
    </details>
    <p className="mt-5 text-xs text-slate-500">Keep this screen open while sending. Unsent drafts are saved on this device when storage is available. Keep your original photos.</p>
  </main>;
}
