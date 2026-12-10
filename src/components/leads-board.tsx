"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { LeadSource, LeadStage } from "@prisma/client";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  archiveLeadAction,
  bulkLeadMutationAction,
  convertLeadToJobResultAction,
  createLeadResultAction,
  deleteLeadAction,
  logLeadContactAction,
  unarchiveLeadAction,
  updateLeadDetailsResultAction,
  updateLeadStageResultAction,
} from "@/app/(app)/actions";
import { formatDisplayPhone, leadContactLinks, leadWaitAlert } from "@/lib/lead-contact";
import type { LeadActivityItem, LeadAttribution } from "@/lib/leads";

export type SerializedLead = {
  id: string;
  jobId: string | null;
  jobName: string | null;
  jobStatus: string | null;
  contactName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  serviceType: string | null;
  source: LeadSource;
  stage: LeadStage;
  notes: string | null;
  lostReason: string | null;
  convertedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  attribution: LeadAttribution;
  lastContact: { at: string; channel: string } | null;
  history: LeadActivityItem[];
};

type MainTab = "open" | "won" | "lost" | "archived" | "all";
type OpenSubFilter = "all" | "NEW" | "waiting" | "CONTACTED" | "ESTIMATE_SENT";
type SortMode = "waiting_first" | "newest" | "updated" | "name";
type BulkAction = "archive" | "unarchive" | "delete" | LeadStage;

const STAGE_OPTIONS: { value: LeadStage; label: string }[] = [
  { value: "NEW", label: "New" },
  { value: "CONTACTED", label: "Contacted" },
  { value: "ESTIMATE_SENT", label: "Estimate Sent" },
  { value: "WON", label: "Won" },
  { value: "LOST", label: "Lost" },
];

const SOURCE_OPTIONS: { value: LeadSource; label: string }[] = [
  { value: "WEBSITE_FORM", label: "Website Form" },
  { value: "PHONE_CALL", label: "Phone Call" },
  { value: "TEXT", label: "Text" },
  { value: "REFERRAL", label: "Referral" },
  { value: "OTHER", label: "Other" },
];

const OPEN_STAGES = new Set<string>(["NEW", "CONTACTED", "SITE_VISIT_SET", "ESTIMATE_SENT"]);

function normalizeDisplayStage(stage: LeadStage): LeadStage {
  return stage === "SITE_VISIT_SET" ? "CONTACTED" : stage;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function relativeTimeAgo(iso: string, nowMs: number): string {
  const diffMs = nowMs - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return "just now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const drawerSummary = "min-h-11 cursor-pointer rounded-xl px-4 py-3 text-sm font-medium text-slate-800 hover:bg-slate-50";
const filterInput = "min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-teal-700";

function leadNotePreview(notes: string | null) {
  return notes?.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(?:Timeline|City|ZIP):/i.test(line) && !/^(?:hi|hello|hey)[!,.:]?$/i.test(line))
    .join(" ");
}

export function LeadsBoard({ leads, demo = false, nowIso }: { leads: SerializedLead[]; demo?: boolean; nowIso?: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const nowDate = useMemo(() => (nowIso ? new Date(nowIso) : new Date()), [nowIso]);
  const nowMs = nowDate.getTime();

  const [tab, setTab] = useState<MainTab>("open");
  const [openFilter, setOpenFilter] = useState<OpenSubFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<LeadSource | "ALL">("ALL");
  const [sortMode, setSortMode] = useState<SortMode>("waiting_first");
  const [query, setQuery] = useState("");
  const [showJobLinked, setShowJobLinked] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [selecting, setSelecting] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkAction, setBulkAction] = useState<BulkAction | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ ids: string[]; label: string; hasLinkedJobs: boolean } | null>(null);

  const [detailLeadId, setDetailLeadId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "error"; jobId?: string } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // New lead form state
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [newService, setNewService] = useState("");
  const [newSource, setNewSource] = useState<LeadSource>("WEBSITE_FORM");
  const [newNotes, setNewNotes] = useState("");
  const [newError, setNewError] = useState("");

  // Detail modal edit state
  const detailLead = useMemo(() => leads.find((l) => l.id === detailLeadId) ?? null, [leads, detailLeadId]);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editService, setEditService] = useState("");
  const [editSource, setEditSource] = useState<LeadSource>("WEBSITE_FORM");
  const [editStage, setEditStage] = useState<LeadStage>("NEW");
  const [editLostReason, setEditLostReason] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState("");
  const [convertJobName, setConvertJobName] = useState("");

  function openDetail(lead: SerializedLead) {
    setDetailLeadId(lead.id);
    setEditName(lead.contactName);
    setEditPhone(lead.phone ?? "");
    setEditEmail(lead.email ?? "");
    setEditAddress(lead.address ?? "");
    setEditService(lead.serviceType ?? "");
    setEditSource(lead.source);
    setEditStage(normalizeDisplayStage(lead.stage));
    setEditLostReason(lead.lostReason ?? "");
    setEditNotes(lead.notes ?? "");
    setEditError("");
    setConvertJobName("");
  }

  // Support #new-lead-form and #lead-<id> deep links
  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyHash = () => {
      const hash = window.location.hash;
      if (hash === "#new-lead-form") {
        setShowNewModal(true);
      } else if (hash.startsWith("#lead-")) {
        const id = hash.slice("#lead-".length);
        const match = leads.find((l) => l.id === id);
        if (match) {
          setOpenFilter("all");
          if (match.archived) setTab("archived");
          else if (match.stage === "WON") setTab("won");
          else if (match.stage === "LOST") setTab("lost");
          else setTab("open");
          openDetail(match);
        }
      }
    };
    const timer = window.setTimeout(applyHash, 0);
    window.addEventListener("hashchange", applyHash);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", applyHash);
    };
  }, [leads]);

  const counts = useMemo(() => {
    let open = 0;
    let newCount = 0;
    let waiting = 0;
    let contacted = 0;
    let estimateSent = 0;
    let won = 0;
    let lost = 0;
    let archived = 0;
    let hiddenLinkedOpen = 0;

    for (const lead of leads) {
      if (lead.archived) {
        archived++;
        continue;
      }
      const st = normalizeDisplayStage(lead.stage);
      if (OPEN_STAGES.has(lead.stage)) {
        if (lead.jobId && !showJobLinked) {
          hiddenLinkedOpen++;
          continue;
        }
        open++;
        if (st === "NEW") {
          newCount++;
          if (leadWaitAlert(new Date(lead.createdAt), nowDate)) waiting++;
        } else if (st === "CONTACTED") {
          contacted++;
        } else if (st === "ESTIMATE_SENT") {
          estimateSent++;
        }
      } else if (st === "WON") {
        won++;
      } else if (st === "LOST") {
        lost++;
      }
    }
    return { open, newCount, waiting, contacted, estimateSent, won, lost, archived, hiddenLinkedOpen, all: leads.length };
  }, [leads, showJobLinked, nowDate]);

  const visibleLeads = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = leads.filter((lead) => {
      const st = normalizeDisplayStage(lead.stage);
      if (tab === "archived") {
        if (!lead.archived) return false;
      } else if (tab === "open") {
        if (lead.archived || !OPEN_STAGES.has(lead.stage)) return false;
        if (lead.jobId && !showJobLinked) return false;
        if (openFilter === "NEW" && st !== "NEW") return false;
        if (openFilter === "CONTACTED" && st !== "CONTACTED") return false;
        if (openFilter === "ESTIMATE_SENT" && st !== "ESTIMATE_SENT") return false;
        if (openFilter === "waiting" && (st !== "NEW" || !leadWaitAlert(new Date(lead.createdAt), nowDate))) return false;
      } else if (tab === "won") {
        if (lead.archived || st !== "WON") return false;
      } else if (tab === "lost") {
        if (lead.archived || st !== "LOST") return false;
      }

      if (sourceFilter !== "ALL" && lead.source !== sourceFilter) return false;

      if (q) {
        const haystack = [
          lead.contactName,
          lead.phone,
          lead.email,
          lead.address,
          lead.serviceType,
          lead.notes,
          lead.lostReason,
          lead.jobName,
          lead.attribution.badge,
          lead.attribution.utmSource,
          lead.attribution.utmCampaign,
          lead.attribution.landingPath,
          lead.attribution.cityZip,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === "name") return a.contactName.localeCompare(b.contactName);
      if (sortMode === "updated") return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      if (sortMode === "newest") return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      // waiting_first: NEW leads oldest-first at top so overdue callbacks never get buried, then others newest-first
      const aNew = normalizeDisplayStage(a.stage) === "NEW" && !a.archived;
      const bNew = normalizeDisplayStage(b.stage) === "NEW" && !b.archived;
      if (aNew && !bNew) return -1;
      if (!aNew && bNew) return 1;
      if (aNew && bNew) return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [leads, tab, openFilter, sourceFilter, query, sortMode, showJobLinked, nowDate]);

  function showMessage(text: string, tone: "ok" | "error" = "ok", jobId?: string) {
    setToast({ text, tone, jobId });
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisible() {
    setSelectedIds(new Set(visibleLeads.map((l) => l.id)));
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      showMessage("Could not copy to clipboard.", "error");
    }
  }

  function handleContactClick(lead: SerializedLead, channel: "call" | "text" | "email") {
    if (!demo) {
      void logLeadContactAction(lead.id, channel);
    }
  }

  function handleQuickStage(lead: SerializedLead, stage: LeadStage) {
    startTransition(async () => {
      const res = await updateLeadStageResultAction({ leadId: lead.id, stage });
      if (!res.ok) {
        showMessage(res.error || "Could not update lead stage.", "error");
        return;
      }
      if (detailLeadId === lead.id) setEditStage(stage);
      if (res.convertedJobId) {
        showMessage(`Marked Won & linked to job "${res.convertedJobName || "New Job"}".`, "ok", res.convertedJobId);
      } else {
        showMessage(`${lead.contactName} moved to ${stage.replaceAll("_", " ")}.`);
      }
      router.refresh();
    });
  }

  function handleArchiveToggle(lead: SerializedLead) {
    startTransition(async () => {
      const res = lead.archived ? await unarchiveLeadAction(lead.id) : await archiveLeadAction(lead.id);
      if (!res.ok) {
        showMessage(res.error || "Could not update archive status.", "error");
        return;
      }
      showMessage(lead.archived ? `${lead.contactName} restored from archive.` : `${lead.contactName} archived.`);
      if (detailLeadId === lead.id && !lead.archived) setDetailLeadId(null);
      router.refresh();
    });
  }

  function requestDelete(targetLeads: SerializedLead[]) {
    if (!targetLeads.length) return;
    const label = targetLeads.length === 1 ? targetLeads[0].contactName : `${targetLeads.length} leads`;
    const hasLinkedJobs = targetLeads.some((l) => Boolean(l.jobId));
    setConfirmDelete({ ids: targetLeads.map((l) => l.id), label, hasLinkedJobs });
  }

  function executeDelete() {
    if (!confirmDelete) return;
    const { ids, label } = confirmDelete;
    startTransition(async () => {
      const res =
        ids.length === 1
          ? await deleteLeadAction(ids[0])
          : await bulkLeadMutationAction({ leadIds: ids, action: "delete" });
      setConfirmDelete(null);
      if (!res.ok) {
        showMessage(res.error || "Could not delete lead.", "error");
        return;
      }
      if (detailLeadId && ids.includes(detailLeadId)) setDetailLeadId(null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      showMessage(`Deleted ${label}.`);
      router.refresh();
    });
  }

  function handleBulkAction(action: "archive" | "unarchive" | "stage", stage?: LeadStage) {
    const ids = [...selectedIds];
    if (!ids.length) return;
    startTransition(async () => {
      const res = await bulkLeadMutationAction({
        leadIds: ids,
        action,
        ...(action === "stage" ? { stage } : {}),
      });
      if (!res.ok) {
        showMessage(res.error || "Bulk update failed.", "error");
        return;
      }
      clearSelection();
      const verb =
        action === "archive"
          ? "Archived"
          : action === "unarchive"
            ? "Unarchived"
            : `Moved to ${stage?.replaceAll("_", " ")} for`;
      showMessage(`${verb} ${res.count} lead${res.count === 1 ? "" : "s"}.`);
      router.refresh();
    });
  }

  function handleCreateLead(event: React.FormEvent) {
    event.preventDefault();
    setNewError("");
    startTransition(async () => {
      const res = await createLeadResultAction({
        contactName: newName,
        phone: newPhone,
        email: newEmail,
        address: newAddress,
        serviceType: newService,
        source: newSource,
        notes: newNotes,
      });
      if (!res.ok) {
        setNewError(res.error || "Could not save lead.");
        return;
      }
      setNewName("");
      setNewPhone("");
      setNewEmail("");
      setNewAddress("");
      setNewService("");
      setNewNotes("");
      setShowNewModal(false);
      if (typeof window !== "undefined" && window.location.hash === "#new-lead-form") {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      showMessage(res.deduped ? "Merged into matching recent lead (12h dedupe)." : "New lead saved.");
      router.refresh();
    });
  }

  function handleSaveDetails(event: React.FormEvent) {
    event.preventDefault();
    if (!detailLead) return;
    setEditError("");
    startTransition(async () => {
      const res = await updateLeadDetailsResultAction({
        leadId: detailLead.id,
        contactName: editName,
        phone: editPhone,
        email: editEmail,
        address: editAddress,
        serviceType: editService,
        source: editSource,
        stage: editStage,
        lostReason: editLostReason,
        notes: editNotes,
      });
      if (!res.ok) {
        setEditError(res.error || "Could not save changes.");
        return;
      }
      showMessage(`Saved changes to ${editName.trim() || detailLead.contactName}.`);
      router.refresh();
    });
  }

  function handleConvertLead(lead: SerializedLead, jobName = "") {
    startTransition(async () => {
      const res = await convertLeadToJobResultAction({ leadId: lead.id, jobName });
      if (!res.ok) {
        showMessage(res.error || "Could not convert lead.", "error");
        return;
      }
      showMessage(`Converted ${lead.contactName} to job "${res.jobName || "Job"}".`, "ok", res.jobId);
      router.refresh();
    });
  }

  const selectedLeads = useMemo(() => leads.filter((l) => selectedIds.has(l.id)), [leads, selectedIds]);
  const detailContact = detailLead ? leadContactLinks(detailLead) : null;
  const detailStage = detailLead ? normalizeDisplayStage(detailLead.stage) : null;
  const nextStage = detailStage === "NEW" ? { value: "CONTACTED", label: "Mark contacted" } as const
    : detailStage === "CONTACTED" ? { value: "ESTIMATE_SENT", label: "Mark estimate sent" } as const
    : detailStage === "LOST" ? { value: "CONTACTED", label: "Reopen" } as const
    : null;
  const selectedBulkAction = bulkAction ?? (tab === "archived" ? "unarchive" : "archive");
  const hasExtraFilters = sourceFilter !== "ALL" || sortMode !== "waiting_first" || tab === "open" && showJobLinked;

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-4 px-1 pb-1">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Leads</h1>
          <p className="mt-1 text-sm text-slate-600">
            {counts.open} open{counts.waiting > 0 && <> <span aria-hidden="true">·</span> {counts.waiting} awaiting reply</>}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-sm font-semibold text-white hover:bg-teal-800"
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          New lead
        </button>
      </header>

      <section aria-label="Lead filters" className="rounded-xl border border-slate-200 bg-white">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
          <div className="relative col-span-2 sm:col-span-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              aria-label="Search leads"
              type="search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); clearSelection(); }}
              placeholder="Search leads"
              className={`${filterInput} pl-9`}
            />
          </div>
          <select
            aria-label="Lead status"
            value={tab === "open" && openFilter !== "all" ? openFilter : tab}
            onChange={(event) => {
              const status = event.target.value;
              setBulkAction(null);
              switch (status) {
                case "NEW":
                case "waiting":
                case "CONTACTED":
                case "ESTIMATE_SENT":
                  setTab("open");
                  setOpenFilter(status);
                  break;
                default:
                  setTab(status as MainTab);
                  setOpenFilter("all");
              }
              clearSelection();
            }}
            className={filterInput}
          >
            <option value="open">Open ({counts.open})</option>
            <optgroup label="Open stages">
              <option value="waiting">Awaiting reply ({counts.waiting})</option>
              <option value="NEW">New ({counts.newCount})</option>
              <option value="CONTACTED">Contacted ({counts.contacted})</option>
              <option value="ESTIMATE_SENT">Estimate sent ({counts.estimateSent})</option>
            </optgroup>
            <option value="won">Won ({counts.won})</option>
            <option value="lost">Lost ({counts.lost})</option>
            <option value="archived">Archived ({counts.archived})</option>
            <option value="all">All leads ({counts.all})</option>
          </select>
          <button
            type="button"
            aria-expanded={showFilters}
            aria-controls="lead-advanced-filters"
            onClick={() => setShowFilters(!showFilters)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 aria-expanded:bg-slate-100"
          >
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
            Filters{hasExtraFilters ? " (active)" : ""}
          </button>
        </div>

        <div id="lead-advanced-filters" hidden={!showFilters}>
          <div className="grid gap-3 border-t border-slate-200 p-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium text-slate-700">
              Source
              <select
                value={sourceFilter}
                onChange={(event) => { setSourceFilter(event.target.value as LeadSource | "ALL"); clearSelection(); }}
                className={filterInput}
              >
                <option value="ALL">All sources</option>
                {SOURCE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-slate-700">
              Sort by
              <select value={sortMode} onChange={(event) => setSortMode(event.target.value as SortMode)} className={filterInput}>
                <option value="waiting_first">Oldest waiting first</option>
                <option value="newest">Newest first</option>
                <option value="updated">Recently updated</option>
                <option value="name">Name A–Z</option>
              </select>
            </label>
            {tab === "open" && (counts.hiddenLinkedOpen > 0 || showJobLinked) ? (
              <label className="flex min-h-8 items-center gap-2 text-sm text-slate-700 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={showJobLinked}
                  onChange={(event) => { setShowJobLinked(event.target.checked); clearSelection(); }}
                  className="size-4 accent-teal-700"
                />
                Include leads linked to jobs
              </label>
            ) : null}
            {hasExtraFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSourceFilter("ALL");
                  setSortMode("waiting_first");
                  setShowJobLinked(false);
                  clearSelection();
                }}
                className="justify-self-start rounded py-1 text-sm font-medium text-teal-800 hover:underline"
              >
                Reset filters
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* Toast Feedback Banner */}
      {toast ? (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-sm font-medium ${
            toast.tone === "error"
              ? "border-red-200 bg-red-50 text-red-900"
              : "border-teal-200 bg-teal-50 text-teal-950"
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span>{toast.text}</span>
            {toast.jobId ? (
              <Link
                href={`/jobs/${toast.jobId}`}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-800 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-900"
              >
                Open Job <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            ) : null}
          </div>
          <button type="button" onClick={() => setToast(null)} className="rounded-lg p-1 hover:bg-black/5" aria-label="Dismiss message">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {selectedIds.size > 0 ? (
        <section aria-label="Bulk lead actions" className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-900 p-3 text-white shadow-md">
          <div className="flex items-center gap-3 text-sm">
            <span className="font-semibold">{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={selectedIds.size === visibleLeads.length ? clearSelection : selectAllVisible}
              className="min-h-9 rounded-md px-2 text-xs font-medium hover:bg-white/10"
            >
              {selectedIds.size === visibleLeads.length ? "Clear" : "Select all shown"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Bulk action"
              value={selectedBulkAction}
              onChange={(event) => setBulkAction(event.target.value as BulkAction)}
              className="min-h-9 rounded-md border border-white/25 bg-slate-800 px-2 text-sm text-white"
            >
              <option value="archive">Archive</option>
              <option value="unarchive">Restore</option>
              <optgroup label="Change stage">
                {STAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </optgroup>
              <option value="delete">Delete permanently</option>
            </select>
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                if (selectedBulkAction === "delete") requestDelete(selectedLeads);
                else if (selectedBulkAction === "archive" || selectedBulkAction === "unarchive") handleBulkAction(selectedBulkAction);
                else handleBulkAction("stage", selectedBulkAction);
              }}
              className="min-h-9 rounded-md bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </section>
      ) : null}

      <section aria-label="Lead results" className="rounded-xl border border-slate-200 bg-white">
        <div className="flex min-h-12 items-center justify-between gap-2 rounded-t-xl border-b border-slate-200 bg-slate-50/70 px-3 sm:px-4">
          <p aria-live="polite" className="text-xs font-medium text-slate-600">
            {visibleLeads.length} {visibleLeads.length === 1 ? "lead" : "leads"}
          </p>
          {selecting || visibleLeads.length > 0 ? (
            <button
              type="button"
              aria-pressed={selecting}
              onClick={() => {
                setSelecting(!selecting);
                setBulkAction(null);
                clearSelection();
              }}
              className="min-h-10 rounded-lg px-2 text-sm font-semibold text-teal-800 hover:bg-teal-50"
            >
              {selecting ? "Done" : "Select"}
            </button>
          ) : null}
        </div>
        {visibleLeads.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-slate-600">
            {query.trim() || hasExtraFilters || openFilter !== "all" && tab === "open"
              ? "No leads match your search or filters."
              : tab === "open" ? "No open leads." : "No leads in this view."}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visibleLeads.map((lead) => {
              const stage = normalizeDisplayStage(lead.stage);
              const waiting = !lead.archived && stage === "NEW" ? leadWaitAlert(new Date(lead.createdAt), nowDate) : null;
              const status = lead.archived ? "Archived" : STAGE_OPTIONS.find((option) => option.value === stage)?.label;
              const context = [lead.serviceType, lead.attribution.cityZip || lead.address].filter(Boolean).join(" · ");
              const preview = lead.stage === "LOST" && lead.lostReason ? lead.lostReason : leadNotePreview(lead.notes);
              const checked = selectedIds.has(lead.id);

              return (
                <li key={lead.id} id={`lead-${lead.id}`} className={`flex scroll-mt-20 items-center last:rounded-b-xl ${checked ? "bg-teal-50" : "hover:bg-slate-50"}`}>
                  {selecting ? (
                    <label className="grid min-h-11 w-11 shrink-0 place-items-center">
                      <input
                        type="checkbox"
                        aria-label={`Select ${lead.contactName}`}
                        checked={checked}
                        onChange={() => toggleSelected(lead.id)}
                        className="size-4 accent-teal-700"
                      />
                    </label>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => selecting ? toggleSelected(lead.id) : openDetail(lead)}
                    aria-label={selecting ? `Toggle selection for ${lead.contactName}` : `Open ${lead.contactName}`}
                    className={`flex min-h-20 min-w-0 flex-1 items-center gap-3 py-3 pr-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700 sm:gap-5 sm:pr-4 ${selecting ? "" : "pl-3 sm:pl-4"}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-950 sm:text-base">{lead.contactName}</span>
                      {context ? <span className="mt-0.5 block truncate text-xs text-slate-700 sm:text-sm">{context}</span> : null}
                      {preview ? <span className="mt-0.5 block truncate text-xs text-slate-500 sm:text-sm">{preview}</span> : null}
                    </span>
                    <span className="shrink-0 text-right text-xs sm:text-sm">
                      <span className={`block font-medium ${waiting ? "text-amber-800" : "text-slate-700"}`}>{waiting || status}</span>
                      {!waiting ? (
                        <time dateTime={lead.createdAt} title={formatDateTime(lead.createdAt)} className="mt-0.5 block text-xs text-slate-500">
                          {formatShortDate(lead.createdAt)}
                        </time>
                      ) : null}
                    </span>
                    {!selecting ? <ChevronRight aria-hidden="true" className="hidden size-4 shrink-0 text-slate-400 sm:block" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* New Lead Modal (#new-lead-form anchor target for FAB) */}
      <div id="new-lead-form" className="scroll-mt-20">
        {showNewModal ? (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
            <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">New Lead</h2>
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  aria-label="Close"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <form onSubmit={handleCreateLead} className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-slate-700">
                  Contact name *
                  <input
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Jane Smith"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Source
                  <select
                    value={newSource}
                    onChange={(e) => setNewSource(e.target.value as LeadSource)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    {SOURCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Phone
                  <input
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="(484) 555-0199"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Email
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="jane@example.com"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                  Address / Town
                  <input
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Bethlehem, PA"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                  Service type
                  <input
                    value={newService}
                    onChange={(e) => setNewService(e.target.value)}
                    placeholder="Bathroom remodel, kitchen, fire restoration…"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                  Notes
                  <textarea
                    rows={3}
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="What did they ask about? Timeline, details…"
                    className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                  />
                </label>
                {newError ? <p className="text-xs font-medium text-red-700 sm:col-span-2">{newError}</p> : null}
                <div className="flex justify-end gap-2 sm:col-span-2">
                  <button
                    type="button"
                    onClick={() => setShowNewModal(false)}
                    className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isPending}
                    className="min-h-11 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isPending ? "Saving…" : "Save Lead"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}
      </div>

      {/* Lead Detail & Edit Drawer / Modal */}
      {detailLead ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50">
          <div key={detailLead.id} role="dialog" aria-modal="true" aria-labelledby="lead-detail-title" className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h2 id="lead-detail-title" className="text-xl font-semibold text-slate-950">{detailLead.contactName}</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {detailLead.archived ? "Archived" : STAGE_OPTIONS.find((option) => option.value === detailStage)?.label} · Received {formatDateTime(detailLead.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailLeadId(null)}
                aria-label="Close lead details"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </header>

            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              <section aria-label="Lead inquiry" className="space-y-3">
                <div className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-slate-600">
                  <span className="font-medium text-slate-800">{detailLead.serviceType || "Service unspecified"}</span>
                  {detailLead.address || detailLead.attribution.cityZip ? (
                    <span>· {detailLead.address || detailLead.attribution.cityZip}</span>
                  ) : null}
                  {detailLead.attribution.timeline ? <span>· {detailLead.attribution.timeline}</span> : null}
                </div>
                {detailLead.notes ? (
                  <p className="whitespace-pre-line break-words rounded-xl bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-800">{detailLead.notes}</p>
                ) : null}
                {detailLead.stage === "LOST" && detailLead.lostReason ? (
                  <p className="text-sm text-slate-700"><strong>Lost reason</strong> {detailLead.lostReason}</p>
                ) : null}
                {detailLead.lastContact ? (
                  <p className="text-xs text-slate-600">Last contact {relativeTimeAgo(detailLead.lastContact.at, nowMs)} via {detailLead.lastContact.channel}</p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  {([
                    { channel: "call", href: detailContact?.call, label: "Call", Icon: Phone },
                    { channel: "text", href: detailContact?.text, label: "Text", Icon: MessageSquare },
                    { channel: "email", href: detailContact?.email, label: "Email", Icon: Mail },
                  ] as const).map(({ channel, href, label, Icon }) => href ? (
                    <a
                      key={channel}
                      href={href}
                      onClick={() => handleContactClick(detailLead, channel)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Icon aria-hidden="true" className="size-4" />
                      {label}
                    </a>
                  ) : null)}
                  {!detailLead.archived && nextStage ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleQuickStage(detailLead, nextStage.value)}
                      className="min-h-10 rounded-lg bg-teal-700 px-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {nextStage.label}
                    </button>
                  ) : null}
                </div>
              </section>

              <details className="rounded-xl border border-slate-200">
                <summary className={drawerSummary}>Edit lead</summary>
                <form onSubmit={handleSaveDetails} className="space-y-3 px-4 pb-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                      Contact name *
                      <input
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Stage
                      <select
                        value={editStage}
                        onChange={(e) => setEditStage(e.target.value as LeadStage)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      >
                        {STAGE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Source
                      <select
                        value={editSource}
                        onChange={(e) => setEditSource(e.target.value as LeadSource)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      >
                        {SOURCE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {editStage === "LOST" ? (
                      <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                        Lost reason
                        <input
                          value={editLostReason}
                          onChange={(e) => setEditLostReason(e.target.value)}
                          placeholder="Price, went with another contractor, out of area, spam…"
                          className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                        />
                      </label>
                    ) : null}
                    <label className="block text-xs font-medium text-slate-700">
                      Phone
                      <input
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Email
                      <input
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                      Address / Town
                      <input
                        value={editAddress}
                        onChange={(e) => setEditAddress(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                      Service type
                      <input
                        value={editService}
                        onChange={(e) => setEditService(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                      Notes
                      <textarea
                        rows={4}
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                      />
                    </label>
                  </div>
                  {editError ? <p className="text-xs font-medium text-red-700">{editError}</p> : null}
                  <button
                    type="submit"
                    disabled={isPending}
                    className="min-h-10 w-full rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isPending ? "Saving…" : "Save Changes"}
                  </button>
                </form>
              </details>

              <details className="rounded-xl border border-slate-200">
                <summary className={drawerSummary}>More details</summary>
                <div className="space-y-3 px-4 pb-3">
                  <section>
                    <h3 className="mb-2 text-sm font-medium text-slate-800">Contact information</h3>
                    <div className="flex flex-wrap gap-2">
                      {detailLead.phone ? (
                        <button
                          type="button"
                          onClick={() => void copyText("phone", formatDisplayPhone(detailLead.phone))}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 hover:bg-slate-100"
                        >
                          {copiedField === "phone" ? <Check className="h-3.5 w-3.5 text-teal-700" /> : <Copy className="h-3.5 w-3.5" />}
                          {formatDisplayPhone(detailLead.phone)}
                        </button>
                      ) : null}
                      {detailLead.email ? (
                        <button
                          type="button"
                          onClick={() => void copyText("email", detailLead.email!)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 hover:bg-slate-100"
                        >
                          {copiedField === "email" ? <Check className="h-3.5 w-3.5 text-teal-700" /> : <Copy className="h-3.5 w-3.5" />}
                          {detailLead.email}
                        </button>
                      ) : null}
                      {detailLead.address ? (
                        <a
                          href={`https://maps.google.com/?q=${encodeURIComponent(detailLead.address)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-teal-800 hover:bg-teal-50"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                          Maps
                        </a>
                      ) : null}
                    </div>
                  </section>

                  <section className="border-t border-slate-200 pt-3">
                    <h3 className="text-sm font-medium text-slate-800">{detailLead.jobId ? "Linked job" : "Convert to job"}</h3>
                    {detailLead.jobId ? (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                        <div>
                          <p className="text-sm font-semibold text-emerald-950">{detailLead.jobName || "Linked Job"}</p>
                          {detailLead.jobStatus ? (
                            <p className="text-xs text-emerald-800">Status: {detailLead.jobStatus.replaceAll("_", " ")}</p>
                          ) : null}
                        </div>
                        <Link
                          href={`/jobs/${detailLead.jobId}`}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800"
                        >
                          Open Job <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <input
                          value={convertJobName}
                          onChange={(e) => setConvertJobName(e.target.value)}
                          placeholder="Custom job name (optional)"
                          className="min-h-10 flex-1 rounded-xl border border-slate-300 px-3 text-sm"
                        />
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleConvertLead(detailLead, convertJobName)}
                          className="min-h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          Convert to Job
                        </button>
                      </div>
                    )}
                  </section>

                  <section className="border-t border-slate-200 pt-3">
                    <h3 className="mb-2 text-sm font-medium text-slate-800">Source and attribution</h3>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-slate-700">
                      <div>
                        <dt className="text-slate-500">Channel</dt>
                        <dd className="font-medium text-slate-900">{detailLead.attribution.badge}</dd>
                      </div>
                      {detailLead.attribution.trafficSource ? (
                        <div>
                          <dt className="text-slate-500">Traffic source</dt>
                          <dd className="font-medium text-slate-900">{detailLead.attribution.trafficSource}</dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.utmSource ? (
                        <div>
                          <dt className="text-slate-500">UTM Source / Medium</dt>
                          <dd className="font-medium text-slate-900">
                            {[detailLead.attribution.utmSource, detailLead.attribution.utmMedium].filter(Boolean).join(" / ")}
                          </dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.utmCampaign ? (
                        <div>
                          <dt className="text-slate-500">Campaign</dt>
                          <dd className="font-medium text-slate-900">{detailLead.attribution.utmCampaign}</dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.landingPath ? (
                        <div>
                          <dt className="text-slate-500">Landing page</dt>
                          <dd className="font-medium text-slate-900">{detailLead.attribution.landingPath}</dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.submissionPage ? (
                        <div>
                          <dt className="text-slate-500">Submission page</dt>
                          <dd className="font-medium text-slate-900">{detailLead.attribution.submissionPage}</dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.referrer ? (
                        <div className="col-span-2">
                          <dt className="text-slate-500">Referrer</dt>
                          <dd className="break-all font-medium text-slate-900">{detailLead.attribution.referrer}</dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.timeline ? (
                        <div>
                          <dt className="text-slate-500">Timeline</dt>
                          <dd className="font-medium text-slate-900">{detailLead.attribution.timeline}</dd>
                        </div>
                      ) : null}
                      {detailLead.attribution.clickId ? (
                        <div>
                          <dt className="text-slate-500">Ad click ID</dt>
                          <dd className="font-medium text-slate-900">{detailLead.attribution.clickId} tracked</dd>
                        </div>
                      ) : null}
                    </dl>
                  </section>

                  {detailLead.history.length > 0 ? (
                    <section className="border-t border-slate-200 pt-3">
                      <h3 className="mb-2 text-sm font-medium text-slate-800">Activity history</h3>
                      <ul className="space-y-1.5 text-xs text-slate-700">
                        {detailLead.history.map((item, idx) => (
                          <li key={`${item.at}-${idx}`} className="flex items-center justify-between gap-2">
                            <span>{item.detail}</span>
                            <span className="shrink-0 text-slate-400">{formatDateTime(item.at)}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                  <div className="border-t border-slate-200 pt-2">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => requestDelete([detailLead])}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete permanently
                    </button>
                  </div>
                </div>
              </details>
            </div>

            <footer className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 p-4">
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleArchiveToggle(detailLead)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                {detailLead.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                {detailLead.archived ? "Restore from archive" : "Archive lead"}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {/* Delete Confirmation Modal */}
      {confirmDelete ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h2 className="text-base font-semibold text-slate-900">Permanently delete {confirmDelete.label}?</h2>
            <p className="mt-2 text-sm text-slate-600">
              This removes the lead record permanently. If you just want it out of your inbox while keeping reporting history, use <strong>Archive</strong> instead.
            </p>
            {confirmDelete.hasLinkedJobs ? (
              <p className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                Linked jobs, customers, invoices, and photos will <strong>not</strong> be deleted.
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="min-h-10 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={executeDelete}
                className="min-h-10 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isPending ? "Deleting…" : "Yes, Delete"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
