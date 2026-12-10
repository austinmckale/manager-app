import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { clientPortalUser, readClientMembership } from "@/lib/client-portal";
import { intakeHistoryForInvites } from "@/lib/intake-history";
import { portalSubmissionStatus } from "@/lib/portal-submission";
import { countPhotoStages } from "@/lib/photo-stage";

export const dynamic = "force-dynamic";
export const metadata = { title: "My uploads | RHI Photos", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function PortalUploadsPage() {
  const user = await clientPortalUser();
  if (!user) redirect("/login");
  const membership = await readClientMembership(user.email);
  if (!membership) notFound();
  const batches = await intakeHistoryForInvites(membership);
  return (
    <div className="min-h-dvh w-full bg-[#f5f2eb] text-stone-900">
      <main className="mx-auto min-h-dvh max-w-lg px-4 py-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-[#b4411b]">RHI Pros</p>
            <h1 className="mt-1 text-2xl font-semibold text-stone-900">My uploads</h1>
          </div>
          <Link href="/portal" className="rounded-xl bg-[#b4411b] px-4 py-2.5 text-sm font-semibold text-white">
            + Upload photos
          </Link>
        </div>
        <p className="mt-2 text-sm text-stone-600">Your job photos and voice notes stay with your account.</p>
        <div className="mt-5 space-y-3">
          {batches.length ? (
            batches.map((batch) => {
              const counts = countPhotoStages(batch.photos);
              const needsAfter = counts.before > 0 && counts.after === 0 && Boolean(batch.location);
              return (
                <article key={batch.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
                  <Link href={`/portal/jobs/${batch.id}`} className="block">
                    <h2 className="font-semibold text-stone-900">
                      {batch.location ||
                        `Job upload · ${new Date(batch.createdAt).toLocaleDateString("en-US", {
                          timeZone: "America/New_York",
                          month: "short",
                          day: "numeric",
                        })}`}
                    </h2>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-stone-600">
                        {batch.photos.length} {batch.photos.length === 1 ? "photo" : "photos"}
                        {batch.voiceId ? " · voice note" : ""}
                      </span>
                      {counts.before > 0 ? (
                        <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-950">
                          {counts.before} Before
                        </span>
                      ) : null}
                      {counts.during > 0 ? (
                        <span className="rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 font-semibold text-sky-950">
                          {counts.during} Progress
                        </span>
                      ) : null}
                      {counts.after > 0 ? (
                        <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-950">
                          {counts.after} After
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-2 text-xs font-semibold text-stone-500">{portalSubmissionStatus(batch)}</p>
                  </Link>
                  {needsAfter ? (
                    <Link
                      href={`/portal?job=${encodeURIComponent(batch.location)}&stage=AFTER`}
                      className="mt-3 inline-flex min-h-9 items-center rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-950"
                    >
                      + Add After photos
                    </Link>
                  ) : null}
                </article>
              );
            })
          ) : (
            <p className="rounded-2xl border border-stone-200 bg-white p-5 text-sm text-stone-600">Your uploads will appear here after you tap Send.</p>
          )}
        </div>
      </main>
    </div>
  );
}
