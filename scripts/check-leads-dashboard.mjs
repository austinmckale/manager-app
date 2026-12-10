// node --import tsx --test scripts/check-leads-dashboard.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  LEAD_ARCHIVED_ACTION,
  LEAD_UNARCHIVED_ACTION,
  deriveLeadAttribution,
  resolveArchivedLeadIds,
} from "../src/lib/leads.ts";
import {
  formatDisplayPhone,
  leadContactLinks,
  leadEmailDraft,
  leadTextMessage,
  leadWaitAlert,
} from "../src/lib/lead-contact.ts";

test("resolveArchivedLeadIds computes chronological archive/unarchive state even with unsorted rows", () => {
  const idA = "10000000-0000-4000-8000-000000000001";
  const idB = "20000000-0000-4000-8000-000000000002";
  const idC = "30000000-0000-4000-8000-000000000003";

  const rows = [
    // Out of chronological order intentionally
    { action: LEAD_UNARCHIVED_ACTION, createdAt: new Date("2026-12-02T12:00:00Z"), metadata: { leadId: idA } },
    { action: LEAD_ARCHIVED_ACTION, createdAt: new Date("2026-12-01T12:00:00Z"), metadata: { leadId: idA } },
    { action: LEAD_ARCHIVED_ACTION, createdAt: new Date("2026-12-01T13:00:00Z"), metadata: { leadId: idB } },
    { action: LEAD_ARCHIVED_ACTION, createdAt: new Date("2026-12-03T12:00:00Z"), metadata: { leadId: idC } },
    { action: LEAD_UNARCHIVED_ACTION, createdAt: new Date("2026-12-02T12:00:00Z"), metadata: { leadId: idC } },
    { action: LEAD_ARCHIVED_ACTION, createdAt: new Date("2026-12-01T12:00:00Z"), metadata: { leadId: idC } },
    { action: LEAD_ARCHIVED_ACTION, createdAt: new Date("2026-12-01T12:00:00Z"), metadata: null },
  ];

  const archived = resolveArchivedLeadIds(rows);
  assert.equal(archived.has(idA), false);
  assert.equal(archived.has(idB), true);
  assert.equal(archived.has(idC), true);
  assert.equal(archived.size, 2);
});

test("deriveLeadAttribution classifies Google Ads, Meta, Marketing Posts, Joist, and Website Form cleanly", () => {
  const gads = deriveLeadAttribution({
    source: "WEBSITE_FORM",
    utmSource: "google",
    utmMedium: "cpc",
    landingPath: "/services/bathroom-remodeling",
    rawPayload: { gclid: "test-gclid", timeline: "As soon as possible", city: "Freemansburg", zip: "18017" },
  });
  assert.equal(gads.badge, "Google Ads");
  assert.equal(gads.tone, "amber");
  assert.equal(gads.clickId, "gclid");
  assert.equal(gads.cityZip, "Freemansburg 18017");
  assert.equal(gads.timeline, "As soon as possible");

  const meta = deriveLeadAttribution({
    source: "WEBSITE_FORM",
    utmSource: "facebook",
    utmCampaign: "spring-patios",
    rawPayload: { fbclid: "fb-123" },
  });
  assert.equal(meta.badge, "Meta · spring-patios");
  assert.equal(meta.tone, "blue");

  const joist = deriveLeadAttribution({
    source: "OTHER",
    externalRef: "joist:estimate:1042",
    rawPayload: { joistContractTotal: 14500 },
  });
  assert.equal(joist.badge, "Joist · $14,500");
  assert.equal(joist.tone, "violet");
  assert.equal(joist.joistTotal, 14500);

  const organic = deriveLeadAttribution({
    source: "WEBSITE_FORM",
    rawPayload: { traffic_source: "Google Organic", referrer: "https://www.google.com" },
  });
  assert.equal(organic.badge, "Google Organic");
  assert.equal(organic.tone, "teal");
});

test("formatDisplayPhone and stage-aware lead contact drafts adapt cleanly per stage", () => {
  assert.equal(formatDisplayPhone("4848610534"), "(484) 861-0534");
  assert.equal(formatDisplayPhone("14848610534"), "(484) 861-0534");
  assert.equal(formatDisplayPhone(null), "");

  const newSms = leadTextMessage({ contactName: "Elizabeth Nastasee", serviceType: "Bathroom Remodel", stage: "NEW" });
  assert.match(newSms, /Thanks for reaching out/);

  const estSms = leadTextMessage({ contactName: "Elizabeth Nastasee", serviceType: "Bathroom Remodel", stage: "ESTIMATE_SENT" });
  assert.match(estSms, /checking in on the estimate/);

  const contactedEmail = leadEmailDraft({ contactName: "Elizabeth Nastasee", serviceType: "Bathroom Remodel", stage: "CONTACTED" });
  assert.match(contactedEmail.body, /walkthrough on the calendar/);

  const links = leadContactLinks({ contactName: "Elizabeth", phone: "(484) 861-0534", email: "liz@example.com", stage: "ESTIMATE_SENT" });
  assert.equal(links.call, "tel:4848610534");
  assert.ok(links.text?.startsWith("sms:4848610534?&body="));
  assert.ok(links.email?.startsWith("mailto:liz%40example.com"));

  const now = new Date("2026-12-10T15:00:00Z");
  assert.equal(leadWaitAlert(new Date("2026-12-10T14:00:00Z"), now), null);
  assert.equal(leadWaitAlert(new Date("2026-12-10T11:00:00Z"), now), "Waiting 4h");
});
