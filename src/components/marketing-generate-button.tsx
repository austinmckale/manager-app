"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const actionButton = "inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-teal-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto";

export function MarketingGenerateButton({
  submissionId,
  hasDraft,
  cloudAi = false,
  selectedAssetIds,
  totalPhotos,
}: {
  submissionId: string;
  hasDraft: boolean;
  cloudAi?: boolean;
  selectedAssetIds?: string[];
  totalPhotos?: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const subsetCount = selectedAssetIds?.length && totalPhotos && selectedAssetIds.length < totalPhotos ? selectedAssetIds.length : 0;
  const label = hasDraft
    ? "Revise with AI"
    : subsetCount
      ? `Analyse ${subsetCount} selected & write captions`
      : "Analyse photos & write captions";

  async function queue() {
    setBusy(true);
    setMessage(cloudAi ? "Analysing photos and writing captions with Google AI Studio…" : "Queuing this request for the local worker.");
    try {
      const response = await fetch("/api/marketing/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId,
          ...(subsetCount && selectedAssetIds?.length ? { selectedAssetIds } : {}),
        }),
        signal: AbortSignal.timeout(cloudAi ? 65000 : 20000),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: unknown;
        status?: unknown;
        claimed?: unknown;
        draftId?: unknown;
        issues?: unknown;
      } | null;
      if (!response.ok || result?.ok === false) {
        const error = typeof result?.error === "string" && result.error.trim() ? result.error : "Could not process this submission. Try again.";
        throw new Error(error);
      }
      const status = typeof result?.status === "string" ? result.status : "";
      const draftId = typeof result?.draftId === "string" ? result.draftId : "";
      if (cloudAi && status === "completed" && draftId) {
        setMessage("Draft ready. Opening review…");
        router.push(`/marketing/review/${draftId}`);
        router.refresh();
        return;
      }
      const claimed = result?.status === "running" || result?.claimed === true;
      setMessage(
        claimed
          ? "The local worker has claimed this request."
          : status === "completed"
            ? "This submission already has a finished draft."
            : status === "failed"
              ? "This request stopped. Try again or check AI setup."
              : status === "held"
                ? "Held for more detail — open AI setup to add context, then retry."
                : "This request is queued for the local worker.",
      );
      router.refresh();
    } catch (error) {
      if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
        setMessage(cloudAi ? "Still finishing in the cloud. Refresh this page in a few seconds to check for the draft." : "The queue request did not confirm. Refresh this submission before trying again.");
      } else {
        const text = error instanceof Error ? error.message : "";
        setMessage(text && text !== "Failed to fetch" ? text : "Could not process this submission. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-300 bg-white p-4" aria-label={label}>
      <button type="button" disabled={busy} aria-busy={busy} aria-describedby="marketing-generate-note marketing-generate-status" onClick={() => void queue()} className={actionButton}>
        {busy ? (cloudAi ? "Analysing & writing…" : "Queuing…") : label}
      </button>
      <p id="marketing-generate-note" className="mt-2 text-sm text-slate-800">
        {cloudAi
          ? subsetCount
            ? `Uses only your ${subsetCount} checked photos (ignoring unchecked shots) via Google AI Studio free tier.`
            : "Runs in the cloud via Google AI Studio (free tier): transcribes any voice note, inspects photos, ranks the lead photo, and drafts Facebook + Google Business copy."
          : "A click queues this request for the local worker. It does not run in this browser, and automatic processing stays unchanged."}
      </p>
      <p id="marketing-generate-status" role="status" className="mt-2 text-sm font-semibold text-slate-900">
        {message}
      </p>
    </section>
  );
}
