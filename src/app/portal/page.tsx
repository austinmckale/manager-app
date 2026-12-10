import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { clientPortalUser, ensurePortalUpload, readClientMembership } from "@/lib/client-portal";
import { CrewPhotoIntake } from "@/components/crew-photo-intake";
import { pendingAfterJobs, recentIntakeLocations } from "@/lib/intake-history";
import { CrewInstallHelp } from "@/components/crew-install-help";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "RHI Photos",
  applicationName: "RHI Photos",
  manifest: "/portal/manifest.webmanifest",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  appleWebApp: { capable: true, title: "RHI Photos", statusBarStyle: "default" },
  icons: { icon: "/send-photos/app-icon.png", apple: "/send-photos/app-icon.png" },
};

export default async function ClientPortalPage({
  searchParams,
}: {
  searchParams?: Promise<{ job?: string; stage?: string }>;
}) {
  const user = await clientPortalUser();
  if (!user) redirect("/login");
  const membership = await readClientMembership(user.email);
  if (!membership) {
    return (
      <main className="mx-auto max-w-lg p-6">
        <h1 className="text-2xl font-semibold">Your RHI Photos portal</h1>
        <p className="mt-3">Your account is signed in. Ask Austin to connect or renew your project access.</p>
        <CrewInstallHelp />
      </main>
    );
  }
  const params = searchParams ? await searchParams : {};
  const initialJob = typeof params.job === "string" ? params.job.trim().slice(0, 150) : "";
  const initialStage = params.stage === "BEFORE" || params.stage === "DURING" || params.stage === "AFTER" ? params.stage : "";
  const [upload, recentJobs, pendingAfter] = await Promise.all([
    ensurePortalUpload(membership),
    recentIntakeLocations(membership).catch(() => []),
    pendingAfterJobs(membership).catch(() => []),
  ]);
  return (
    <CrewPhotoIntake
      token={upload.token}
      packs={[]}
      draftKey={membership.id}
      jobsHref="/portal/jobs"
      recentJobs={recentJobs}
      pendingAfter={pendingAfter}
      initialJob={initialJob}
      initialStage={initialStage}
      showReports={false}
      showAccountSwitch
    />
  );
}
