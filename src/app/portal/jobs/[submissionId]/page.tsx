/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { clientPortalUser, readClientMembership } from "@/lib/client-portal";
import { intakeHistoryForInvites } from "@/lib/intake-history";
import { photoGroups } from "@/lib/portal-submission";
import { photoStageBadge } from "@/lib/photo-stage";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your job upload | RHI Photos", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function PortalJobPage({ params }: { params: Promise<{ submissionId: string }> }) {
  const user = await clientPortalUser();
  if (!user) redirect("/login");
  const membership = await readClientMembership(user.email);
  if (!membership) notFound();
  const { submissionId } = await params;
  const batch = (await intakeHistoryForInvites(membership, submissionId)).find((item) => item.id === submissionId);
  if (!batch) notFound();
  const photoCount = batch.photos.length;
  return (
    <main className="mx-auto min-h-dvh max-w-lg bg-[#faf8f4] px-5 py-7 text-slate-900">
      <Link href="/portal/jobs" className="text-sm text-[#b4411b] underline">← My uploads</Link>
      <h1 className="mt-5 text-2xl font-semibold">{batch.location || "Your job upload"}</h1>
      <p className="mt-2 text-sm text-slate-600">
        {photoCount} {photoCount === 1 ? "photo" : "photos"} received ·{" "}
        {new Date(batch.createdAt).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} ET
      </p>
      {photoGroups.map((group) => {
        const photos = batch.photos.filter((photo) => (photo.stage ?? "") === group.value);
        if (!photos.length) return null;
        const badge = photoStageBadge(group.value || null);
        return (
          <section key={group.value} className="mt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.pillClass}`}>{group.label} · {photos.length}</span>
            </h2>
            <ul className="mt-2 grid grid-cols-2 gap-2">
              {photos.map((photo) => (
                <li key={photo.id}>
                  <img src={`/portal/jobs/${batch.id}/media/${photo.id}`} alt={photo.fileName} className="aspect-square w-full rounded-xl object-cover" />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {batch.note ? (
        <section className="mt-5 rounded-2xl border bg-white p-4">
          <h2 className="font-semibold">Your note</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm">{batch.note}</p>
        </section>
      ) : null}
      {batch.voiceId ? (
        <section className="mt-5 rounded-2xl border bg-white p-4">
          <h2 className="font-semibold">Your voice note</h2>
          <audio controls src={`/portal/jobs/${batch.id}/media/${batch.voiceId}`} className="mt-3 w-full" />
          {batch.transcript ? <p className="mt-3 whitespace-pre-wrap text-sm">{batch.transcript}</p> : null}
          {batch.voiceFailed ? <p className="mt-3 text-sm text-slate-700">The recording arrived. We couldn’t turn it into text, but you can still play it here.</p> : null}
          {batch.voicePending && !batch.voiceFailed ? <p className="mt-3 text-sm text-slate-600">The recording arrived and is waiting to be turned into text.</p> : null}
        </section>
      ) : null}
    </main>
  );
}
