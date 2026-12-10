import { Suspense } from "react";
import { LeadSource, LeadStage } from "@prisma/client";
import { LeadsBoard, type SerializedLead } from "@/components/leads-board";
import { RoutePanelSkeleton } from "@/components/route-panel-skeleton";
import { requireAuth } from "@/lib/auth";
import { isDemoMode } from "@/lib/demo";
import { deriveLeadAttribution, getArchivedLeadIds, getLeadActivitySummary } from "@/lib/leads";
import { prisma } from "@/lib/prisma";
import { createRoutePerf } from "@/lib/route-perf";

export default function LeadsPage() {
  return (
    <Suspense fallback={<RoutePanelSkeleton cards={4} sections={5} />}>
      <LeadsPageContent />
    </Suspense>
  );
}

async function LeadsPageContent() {
  const perf = createRoutePerf("/leads");
  let orgId = "";
  let role = "";
  try {
    const auth = await perf.time("auth", () => requireAuth());
    orgId = auth.orgId;
    role = auth.role;

    const demo = isDemoMode();

    const serializedLeads: SerializedLead[] = await perf.time("leads_query", async () => {
      if (demo) {
        const now = new Date();
        const older = new Date(now.getTime() - 4 * 60 * 60 * 1000);
        return [
          {
            id: "demo-lead-1",
            jobId: null,
            jobName: null,
            jobStatus: null,
            contactName: "Samantha Reed",
            phone: "4845559090",
            email: "samantha@example.com",
            address: "14 Cedar St, Bethlehem, PA",
            serviceType: "Water Damage Restoration",
            source: LeadSource.WEBSITE_FORM,
            stage: LeadStage.NEW,
            notes: "Basement water damage from burst pipe; needs estimate ASAP.",
            lostReason: null,
            convertedAt: null,
            createdAt: older.toISOString(),
            updatedAt: older.toISOString(),
            archived: false,
            attribution: deriveLeadAttribution({
              source: LeadSource.WEBSITE_FORM,
              utmSource: "google",
              utmMedium: "cpc",
              landingPath: "/services/water-damage",
              rawPayload: { timeline: "As soon as possible", gclid: "demo" },
            }),
            lastContact: null,
            history: [{ action: "lead.intake.webhook", at: older.toISOString(), detail: "Arrived from website form" }],
          },
          {
            id: "demo-lead-2",
            jobId: null,
            jobName: null,
            jobStatus: null,
            contactName: "John Ortiz",
            phone: "4845551212",
            email: null,
            address: "800 North Ave, Allentown, PA",
            serviceType: "Bathroom Remodel",
            source: LeadSource.PHONE_CALL,
            stage: LeadStage.CONTACTED,
            notes: "Walkthrough scheduled for Thursday afternoon.",
            lostReason: null,
            convertedAt: null,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
            archived: false,
            attribution: deriveLeadAttribution({ source: LeadSource.PHONE_CALL }),
            lastContact: { at: now.toISOString(), channel: "call" },
            history: [{ action: "lead.created", at: now.toISOString(), detail: "Created manually" }],
          },
        ];
      }

      // Query all open leads (never truncated) + recent closed leads + archived/activity metadata in parallel.
      const [openLeads, closedLeads, archivedIds] = await Promise.all([
        prisma.lead.findMany({
          where: {
            orgId: auth.orgId,
            stage: { in: [LeadStage.NEW, LeadStage.CONTACTED, LeadStage.SITE_VISIT_SET, LeadStage.ESTIMATE_SENT] },
          },
          orderBy: { createdAt: "desc" },
          take: 400,
          select: {
            id: true,
            jobId: true,
            contactName: true,
            phone: true,
            email: true,
            address: true,
            serviceType: true,
            source: true,
            stage: true,
            notes: true,
            lostReason: true,
            convertedAt: true,
            createdAt: true,
            updatedAt: true,
            externalRef: true,
            utmSource: true,
            utmMedium: true,
            utmCampaign: true,
            landingPath: true,
            rawPayload: true,
            job: { select: { jobName: true, status: true } },
          },
        }),
        prisma.lead.findMany({
          where: {
            orgId: auth.orgId,
            stage: { in: [LeadStage.WON, LeadStage.LOST] },
          },
          orderBy: { updatedAt: "desc" },
          take: 300,
          select: {
            id: true,
            jobId: true,
            contactName: true,
            phone: true,
            email: true,
            address: true,
            serviceType: true,
            source: true,
            stage: true,
            notes: true,
            lostReason: true,
            convertedAt: true,
            createdAt: true,
            updatedAt: true,
            externalRef: true,
            utmSource: true,
            utmMedium: true,
            utmCampaign: true,
            landingPath: true,
            rawPayload: true,
            job: { select: { jobName: true, status: true } },
          },
        }),
        getArchivedLeadIds(auth.orgId),
      ]);

      const combined = [...openLeads, ...closedLeads];
      const { historyByLeadId, lastContactByLeadId } = await getLeadActivitySummary(
        auth.orgId,
        combined.map((lead) => lead.id),
      );

      return combined.map((lead) => ({
        id: lead.id,
        jobId: lead.jobId,
        jobName: lead.job?.jobName ?? null,
        jobStatus: lead.job?.status ?? null,
        contactName: lead.contactName,
        phone: lead.phone,
        email: lead.email,
        address: lead.address,
        serviceType: lead.serviceType,
        source: lead.source,
        stage: lead.stage,
        notes: lead.notes,
        lostReason: lead.lostReason,
        convertedAt: lead.convertedAt ? lead.convertedAt.toISOString() : null,
        createdAt: lead.createdAt.toISOString(),
        updatedAt: lead.updatedAt.toISOString(),
        archived: archivedIds.has(lead.id),
        attribution: deriveLeadAttribution(lead),
        lastContact: lastContactByLeadId.get(lead.id) ?? null,
        history: historyByLeadId.get(lead.id) ?? [],
      }));
    });

    return <LeadsBoard leads={serializedLeads} demo={demo} nowIso={new Date().toISOString()} />;
  } finally {
    perf.flush({ orgId, role });
  }
}
