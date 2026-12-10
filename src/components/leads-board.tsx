"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { LeadSource, LeadStage } from "@prisma/client";
import {
  Archive,
  ArchiveRestore,
  Check,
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

function stageBadgeClasses(stage: LeadStage): string {
  const s = normalizeDisplayStage(stage);
  if (s === "NEW") return "bg-amber-100 text-amber-900 border-amber-200";
  if (s === "CONTACTED") return "bg-sky-100 text-sky-900 border-sky-200";
  if (s === "ESTIMATE_SENT") return "bg-violet-100 text-violet-900 border-violet-200";
  if (s === "WON") return "bg-emerald-100 text-emerald-900 border-emerald-200";
  return "bg-slate-100 text-slate-700 border-slate-200";
}

function attributionBadgeClasses(tone: LeadAttribution["tone"]): string {
  if (tone === "amber") return "bg-amber-50 text-amber-800 border-amber-200";
  if (tone === "blue") return "bg-blue-50 text-blue-800 border-blue-200";
  if (tone === "violet") return "bg-violet-50 text-violet-800 border-violet-200";
  if (tone === "teal") return "bg-teal-50 text-teal-800 border-teal-200";
  return "bg-slate-50 text-slate-600 border-slate-200";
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

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkStage, setBulkStage] = useState<LeadStage>("CONTACTED");
  const [confirmDelete, setConfirmDelete] = useState<{ ids: string[]; label: string; hasLinkedJobs: boolean } | null>(null);

  const [detailLeadId, setDetailLeadId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "error"; jobId?: string } | null>(null);
  const [recentlyContactedId, setRecentlyContactedId] = useState<string | null>(null);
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
    if (lead.stage === "NEW") setRecentlyContactedId(lead.id);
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
      if (recentlyContactedId === lead.id) setRecentlyContactedId(null);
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

  function handleBulkAction(action: "archive" | "unarchive" | "stage") {
    const ids = [...selectedIds];
    if (!ids.length) return;
    startTransition(async () => {
      const res = await bulkLeadMutationAction({
        leadIds: ids,
        action,
        ...(action === "stage" ? { stage: bulkStage } : {}),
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
            : `Moved to ${bulkStage.replaceAll("_", " ")} for`;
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

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Leads</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-medium text-slate-900">{counts.open} open</span>
              {counts.waiting > 0 ? (
                <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700">
                  {counts.waiting} waiting 2h+
                </span>
              ) : null}
              <span>· {counts.won} won</span>
              <span>· {counts.lost} lost</span>
              {counts.archived > 0 ? <span>· {counts.archived} archived</span> : null}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            New Lead
          </button>
        </div>

        {/* Status Tabs */}
        <div className="mt-4 flex gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { id: "open", label: "Open", count: counts.open },
              { id: "won", label: "Won", count: counts.won },
              { id: "lost", label: "Lost", count: counts.lost },
              { id: "archived", label: "Archived", count: counts.archived },
              { id: "all", label: "All", count: counts.all },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  clearSelection();
                }}
                className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {item.label}
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                    active ? "bg-white/20 text-white" : "bg-slate-200/80 text-slate-700"
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Sub-stage filters on Open tab */}
        {tab === "open" ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All Open (${counts.open})` },
                { id: "NEW", label: `New (${counts.newCount})` },
                { id: "waiting", label: `Waiting 2h+ (${counts.waiting})` },
                { id: "CONTACTED", label: `Contacted (${counts.contacted})` },
                { id: "ESTIMATE_SENT", label: `Estimate Sent (${counts.estimateSent})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setOpenFilter(pill.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  openFilter === pill.id
                    ? pill.id === "waiting"
                      ? "bg-red-700 text-white"
                      : "bg-teal-700 text-white"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        ) : null}

        {/* Search, Source Filter & Sort */}
        <div className="mt-3 grid gap-2 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, phone, town, service, notes, campaign…"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as LeadSource | "ALL")}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800"
            >
              <option value="ALL">All sources</option>
              {SOURCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <select
              aria-label="Sort leads"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800"
            >
              <option value="waiting_first">Oldest waiting first</option>
              <option value="newest">Newest first</option>
              <option value="updated">Recently updated</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
        </div>

        {tab === "open" && (counts.hiddenLinkedOpen > 0 || showJobLinked) ? (
          <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={showJobLinked}
              onChange={(e) => setShowJobLinked(e.target.checked)}
              className="rounded border-slate-300"
            />
            Show imported open leads already linked to jobs ({counts.hiddenLinkedOpen > 0 ? counts.hiddenLinkedOpen : "shown"})
          </label>
        ) : null}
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

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 ? (
        <section className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-900 bg-slate-900 p-3 text-white shadow-lg">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span>{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={selectAllVisible}
              className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium hover:bg-white/20"
            >
              All ({visibleLeads.length})
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium hover:bg-white/20"
            >
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <select
                aria-label="Bulk stage"
                value={bulkStage}
                onChange={(e) => setBulkStage(e.target.value as LeadStage)}
                className="min-h-9 rounded-lg border border-white/20 bg-slate-800 px-2 text-xs text-white"
              >
                {STAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleBulkAction("stage")}
                className="min-h-9 rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
              >
                Move
              </button>
            </div>
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleBulkAction(tab === "archived" ? "unarchive" : "archive")}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-white/15 px-3 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-50"
            >
              {tab === "archived" ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
              {tab === "archived" ? "Unarchive" : "Archive"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => requestDelete(selectedLeads)}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>
        </section>
      ) : null}

      {/* Lead Cards List */}
      {visibleLeads.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-slate-900">No leads match this view.</p>
          <p className="mt-1 text-xs text-slate-500">
            {query || sourceFilter !== "ALL"
              ? "Try clearing your search or source filter."
              : tab === "archived"
                ? "Archived leads stay safely out of your callback queue and can be restored anytime."
                : "New inquiries from rhipros.com or manual entries will show up here."}
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {visibleLeads.map((lead) => {
            const displayStage = normalizeDisplayStage(lead.stage);
            const contact = leadContactLinks({
              contactName: lead.contactName,
              phone: lead.phone,
              email: lead.email,
              serviceType: lead.serviceType,
              stage: displayStage,
            });
            const waiting = !lead.archived && displayStage === "NEW" ? leadWaitAlert(new Date(lead.createdAt), nowDate) : null;
            const checked = selectedIds.has(lead.id);
            const displayPhone = formatDisplayPhone(lead.phone);
            const contactButtons = [
              contact.call ? { key: "call" as const, href: contact.call, label: "Call", icon: Phone, style: "bg-teal-700 text-white hover:bg-teal-800" } : null,
              contact.text ? { key: "text" as const, href: contact.text, label: "Text", icon: MessageSquare, style: "border border-teal-700 text-teal-800 hover:bg-teal-50" } : null,
              contact.email ? { key: "email" as const, href: contact.email, label: "Email", icon: Mail, style: "border border-slate-300 text-slate-800 hover:bg-slate-50" } : null,
            ].filter((btn): btn is NonNullable<typeof btn> => btn !== null);

            return (
              <article
                key={lead.id}
                id={`lead-${lead.id}`}
                className={`scroll-mt-20 rounded-2xl border bg-white p-4 transition-colors ${
                  checked ? "border-teal-600 ring-1 ring-teal-600" : "border-slate-200"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Select ${lead.contactName}`}
                    checked={checked}
                    onChange={() => toggleSelected(lead.id)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  <div className="min-w-0 flex-1">
                    {/* Top Row: Name + Badges + Date */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetail(lead)}
                            className="text-left text-base font-semibold text-slate-900 hover:text-teal-800 hover:underline"
                          >
                            {lead.contactName}
                          </button>
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${stageBadgeClasses(lead.stage)}`}>
                            {displayStage.replaceAll("_", " ")}
                          </span>
                          {lead.archived ? (
                            <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              Archived
                            </span>
                          ) : null}
                          {waiting ? (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                              {waiting}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                          <span className="font-medium text-slate-800">{lead.serviceType || "Service TBD"}</span>
                          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${attributionBadgeClasses(lead.attribution.tone)}`}>
                            {lead.attribution.badge}
                          </span>
                          {lead.attribution.timeline ? (
                            <span className="text-slate-500">· {lead.attribution.timeline}</span>
                          ) : null}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs text-slate-400" title={formatDateTime(lead.createdAt)}>
                        {formatShortDate(lead.createdAt)}
                      </span>
                    </div>

                    {/* Contact + Address line */}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      {displayPhone ? <span>{displayPhone}</span> : null}
                      {lead.email ? <span className="truncate">{lead.email}</span> : null}
                      {lead.address ? (
                        <span className="inline-flex items-center gap-1 text-slate-700">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" />
                          {lead.address}
                        </span>
                      ) : lead.attribution.cityZip ? (
                        <span className="inline-flex items-center gap-1 text-slate-700">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" />
                          {lead.attribution.cityZip}
                        </span>
                      ) : null}
                    </div>

                    {lead.stage === "LOST" && lead.lostReason ? (
                      <p className="mt-1.5 text-xs text-slate-600">
                        <span className="font-semibold text-slate-700">Lost reason:</span> {lead.lostReason}
                      </p>
                    ) : null}

                    {lead.lastContact ? (
                      <p className="mt-1 text-[11px] text-teal-800">
                        Last reached out {relativeTimeAgo(lead.lastContact.at, nowMs)} via {lead.lastContact.channel}
                      </p>
                    ) : null}

                    {lead.notes ? (
                      <p className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        {lead.notes}
                      </p>
                    ) : null}

                    {/* Quick Outreach Prompt right after tapping Call/Text/Email on a NEW lead */}
                    {recentlyContactedId === lead.id && displayStage === "NEW" ? (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-950">
                        <span>Just reached out to {lead.contactName}?</span>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleQuickStage(lead, "CONTACTED")}
                          className="rounded-lg bg-teal-700 px-3 py-1 font-semibold text-white hover:bg-teal-800"
                        >
                          Mark Contacted
                        </button>
                      </div>
                    ) : null}

                    {/* Contact + Progression + Management Actions */}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {contactButtons.map((btn) => {
                        const Icon = btn.icon;
                        return (
                          <a
                            key={btn.key}
                            href={btn.href}
                            onClick={() => handleContactClick(lead, btn.key)}
                            className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${btn.style}`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {btn.label}
                          </a>
                        );
                      })}

                      {/* Smart primary progression button */}
                      {lead.archived ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleArchiveToggle(lead)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          <ArchiveRestore className="h-3.5 w-3.5" />
                          Restore
                        </button>
                      ) : displayStage === "NEW" ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleQuickStage(lead, "CONTACTED")}
                          className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Mark Contacted
                        </button>
                      ) : displayStage === "CONTACTED" ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleQuickStage(lead, "ESTIMATE_SENT")}
                          className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Estimate Sent
                        </button>
                      ) : displayStage === "ESTIMATE_SENT" && !lead.jobId ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleConvertLead(lead)}
                          className="inline-flex min-h-10 items-center rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          Convert to Job
                        </button>
                      ) : displayStage === "LOST" ? (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleQuickStage(lead, "CONTACTED")}
                          className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Reopen
                        </button>
                      ) : null}

                      {lead.jobId ? (
                        <Link
                          href={`/jobs/${lead.jobId}`}
                          className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          Open Job <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      ) : null}

                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(lead)}
                          className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          Details
                        </button>
                        {!lead.archived ? (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleArchiveToggle(lead)}
                            title="Archive lead"
                            aria-label={`Archive ${lead.contactName}`}
                            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
                          >
                            <Archive className="h-4 w-4" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => requestDelete([lead])}
                          title="Delete lead"
                          aria-label={`Delete ${lead.contactName}`}
                          className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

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
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{detailLead.contactName}</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Created {formatDateTime(detailLead.createdAt)} · Updated {formatDateTime(detailLead.updatedAt)}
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
              {/* Quick Copy / Contact Strip */}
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

              {/* Edit Details & Stage Form */}
              <form onSubmit={handleSaveDetails} className="space-y-3 rounded-2xl border border-slate-200 p-4">
                <h3 className="text-sm font-semibold text-slate-900">Lead details & stage</h3>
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

              {/* Convert to Job / Linked Job */}
              <section className="rounded-2xl border border-slate-200 p-4">
                <h3 className="text-sm font-semibold text-slate-900">Job link</h3>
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

              {/* Attribution & Source Metadata */}
              <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                <h3 className="text-sm font-semibold text-slate-900">Attribution & inquiry info</h3>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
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

              {/* Activity Timeline */}
              {detailLead.history.length > 0 ? (
                <section className="rounded-2xl border border-slate-200 p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Activity history</h3>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                    {detailLead.history.map((item, idx) => (
                      <li key={`${item.at}-${idx}`} className="flex items-center justify-between gap-2">
                        <span>{item.detail}</span>
                        <span className="shrink-0 text-slate-400">{formatDateTime(item.at)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>

            {/* Archive & Delete Footer */}
            <footer className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 p-4">
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleArchiveToggle(detailLead)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                {detailLead.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                {detailLead.archived ? "Restore from Archive" : "Archive Lead"}
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => requestDelete([detailLead])}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                Delete Permanently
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
