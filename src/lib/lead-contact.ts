/**
 * One-tap ways to answer a lead from its card. Texts and emails open on Ryan's phone with a
 * message already written in his voice, tailored to the lead's stage, so they go out from
 * his own number and inbox.
 */

const WAIT_ALERT_MINUTES = 120;

type LeadLike = {
  contactName: string;
  phone?: string | null;
  email?: string | null;
  serviceType?: string | null;
  stage?: string | null;
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

const projectPhrase = (service?: string | null) => {
  const value = (service ?? "").trim().toLowerCase();
  return value ? `your ${value} project` : "your project";
};

export function formatDisplayPhone(phone?: string | null): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return phone.trim();
}

export function leadTextMessage(lead: LeadLike) {
  const name = firstName(lead.contactName);
  const project = projectPhrase(lead.serviceType);
  if (lead.stage === "ESTIMATE_SENT") {
    return `Hi ${name}, this is Ryan with RHI Pros checking in on the estimate I sent over for ${project}. Let me know if you have any questions or want to talk through any details.`;
  }
  if (lead.stage === "CONTACTED" || lead.stage === "SITE_VISIT_SET") {
    return `Hi ${name}, this is Ryan with RHI Pros following up on ${project}. Let me know what day/time works best to walk through it together.`;
  }
  if (lead.stage === "WON") {
    return `Hi ${name}, this is Ryan with RHI Pros checking in on ${project} to coordinate our schedule and next steps.`;
  }
  return `Hi ${name}, this is Ryan with RHI Pros. Thanks for reaching out about ${project}. When's a good time to talk?`;
}

export function leadEmailDraft(lead: LeadLike) {
  const name = firstName(lead.contactName);
  const project = projectPhrase(lead.serviceType);
  const subject = `${project.replace(/^your/, "Your")} – RHI Pros`;
  let opener = `Thanks for reaching out about ${project}. I'd like to hear a little more about what you have in mind and set up a time to see the space.`;
  let ask = "What's the best number and time to reach you?";

  if (lead.stage === "ESTIMATE_SENT") {
    opener = `Just checking in to make sure you received the estimate for ${project}.`;
    ask = "Happy to walk through any line items, adjust options, or answer questions whenever you're ready.";
  } else if (lead.stage === "CONTACTED" || lead.stage === "SITE_VISIT_SET") {
    opener = `Following up on ${project} so we can get your walkthrough on the calendar.`;
    ask = "What days and times work best for you this week?";
  } else if (lead.stage === "WON") {
    opener = `Excited to get started on ${project}.`;
    ask = "Let me know if you have any questions before we kick things off.";
  }

  const body = [
    `Hi ${name},`,
    "",
    opener,
    "",
    ask,
    "",
    "Thanks,",
    "Ryan",
    "RHI Pros · (484) 706-9229",
  ].join("\n");
  return { subject, body };
}

const phoneDigits = (phone?: string | null) => (phone ?? "").replace(/[^\d+]/g, "");

export function leadContactLinks(lead: LeadLike) {
  const digits = phoneDigits(lead.phone);
  const email = (lead.email ?? "").trim();
  const draft = leadEmailDraft(lead);
  return {
    call: digits ? `tel:${digits}` : null,
    // "?&body=" works on both iPhone and Android.
    text: digits ? `sms:${digits}?&body=${encodeURIComponent(leadTextMessage(lead))}` : null,
    email: email
      ? `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`
      : null,
  };
}

/** How long a NEW lead has been waiting, once it is past the two-hour callback promise. */
export function leadWaitAlert(createdAt: Date, now = new Date()) {
  const minutes = Math.floor((now.getTime() - createdAt.getTime()) / 60_000);
  if (minutes < WAIT_ALERT_MINUTES) return null;
  if (minutes < 60 * 24) return `Waiting ${Math.floor(minutes / 60)}h`;
  const days = Math.floor(minutes / (60 * 24));
  return `Waiting ${days} day${days === 1 ? "" : "s"}`;
}
