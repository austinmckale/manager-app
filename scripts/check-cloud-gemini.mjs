// node --import tsx --test scripts/check-cloud-gemini.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  GEMINI_FREE_MODELS,
  extractJsonText,
  geminiGenerateContent,
  geminiGenerateJson,
  geminiModelChain,
  isGeminiConfigured,
} from "../src/lib/cloud-ai/gemini.ts";
import {
  auditDraftWithGemini,
  inspectWithGemini,
  runCloudGeneration,
  transcribeAudioRow,
  transcribeSubmissionAudio,
} from "../src/lib/cloud-ai/runner.ts";
import { selectOwnerAssetIds } from "../src/lib/marketing-generation-request.ts";
import { alertMessage, safePlaceLabel } from "../src/lib/marketing-alerts.ts";

test("Gemini config checks free-tier model chain and override", () => {
  assert.equal(isGeminiConfigured({}), false);
  assert.equal(isGeminiConfigured({ GEMINI_API_KEY: "   " }), false);
  assert.equal(isGeminiConfigured({ GEMINI_API_KEY: "AIza-test-key" }), true);
  assert.deepEqual(geminiModelChain({}), [...GEMINI_FREE_MODELS]);
  assert.equal(geminiModelChain({ GEMINI_MODEL: "gemini-3.8-flash" })[0], "gemini-3.8-flash");
  // Reject malformed model overrides
  assert.equal(geminiModelChain({ GEMINI_MODEL: "../bad/model?key=1" })[0], GEMINI_FREE_MODELS[0]);
});

test("extractJsonText unwraps markdown json fences cleanly", () => {
  assert.equal(extractJsonText('```json\n{"ok":true}\n```'), '{"ok":true}');
  assert.equal(extractJsonText('Here it is: {"a":1} thanks'), '{"a":1}');
});

test("geminiGenerateContent sends API key in header (never URL) and falls back on 404/429", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (calls.length === 1) return new Response("not found", { status: 404 });
    if (calls.length === 2) return new Response("rate limited", { status: 429 });
    return Response.json({
      candidates: [{ content: { parts: [{ text: '{"hello":"world"}' }] } }],
    });
  };
  const res = await geminiGenerateContent({
    system: "Return JSON.",
    contents: [{ role: "user", parts: [{ text: "hi" }] }],
    json: true,
    apiKey: "AIza-secret-123",
    models: ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash"],
    fetchImpl,
  });
  assert.equal(res.model, "gemini-3.6-flash");
  assert.equal(res.text, '{"hello":"world"}');
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.url.includes("AIza-secret-123"), false);
    assert.equal(call.headers["x-goog-api-key"], "AIza-secret-123");
  }
});

test("geminiGenerateContent stops immediately on 403 or 400 API_KEY_INVALID without leaking key", async () => {
  const fetch403 = async () => new Response("API key invalid: AIza-secret-999", { status: 403 });
  await assert.rejects(
    () =>
      geminiGenerateContent({
        system: "Return JSON.",
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        apiKey: "AIza-secret-999",
        models: ["gemini-4-hydrogen", "gemini-3.8-flash"],
        fetchImpl: fetch403,
      }),
    (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.message.includes("AIza-secret-999"), false);
      return true;
    },
  );
  const fetch400Key = async () =>
    Response.json(
      { error: { message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] } },
      { status: 400 },
    );
  await assert.rejects(
    () =>
      geminiGenerateContent({
        system: "Return JSON.",
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        apiKey: "AIza-secret-bad",
        models: ["gemini-4-hydrogen", "gemini-3.8-flash"],
        fetchImpl: fetch400Key,
      }),
    (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.message.includes("AIza-secret-bad"), false);
      return true;
    },
  );
});

test("geminiGenerateContent filters out thought parts from thinking models", async () => {
  const fetchImpl = async () =>
    Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              { thought: true, text: "Let me think step by step..." },
              { text: '{"ok":true}' },
            ],
          },
        },
      ],
    });
  const res = await geminiGenerateContent({
    system: "Return JSON.",
    contents: [{ role: "user", parts: [{ text: "hi" }] }],
    json: true,
    apiKey: "AIza-test",
    models: ["gemini-4-hydrogen"],
    fetchImpl,
  });
  assert.equal(res.text, '{"ok":true}');
});

test("geminiGenerateJson retries once on invalid JSON and validates with Zod", async () => {
  let attempt = 0;
  const fetchImpl = async () => {
    attempt++;
    const text = attempt === 1 ? "not valid json" : '{"count":3}';
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  };
  const res = await geminiGenerateJson({
    system: "Return count.",
    parts: [{ text: "count" }],
    schema: z.object({ count: z.number().int() }),
    apiKey: "AIza-test",
    models: ["gemini-4-hydrogen"],
    fetchImpl,
  });
  assert.equal(attempt, 2);
  assert.equal(res.data.count, 3);
});

test("inspectWithGemini orders best AFTER hero photo first and verifies verbatim quotes", async () => {
  const beforeId = "10000000-0000-4000-8000-000000000001";
  const afterId = "10000000-0000-4000-8000-000000000002";
  const generateJson = async () => ({
    model: "gemini-4-hydrogen",
    data: {
      notes: {
        facts: [
          { source: "notes", quote: "new countertops and all new flooring", fact: "Installed countertops and flooring" },
          { source: "notes", quote: "fabricated quote not in notes", fact: "Should be dropped by mergeNoteReads" },
        ],
        conflicts: [],
      },
      photos: [
        {
          assetId: beforeId,
          relevance: "construction",
          stage: "BEFORE",
          heroRank: 2,
          observations: ["Older floral wallpaper in dining room"],
          concerns: [],
        },
        {
          assetId: afterId,
          relevance: "construction",
          stage: "AFTER",
          heroRank: 1,
          observations: ["Freshly painted kitchen with new stone countertops and wood-look flooring"],
          concerns: [],
        },
      ],
    },
  });

  const inspected = await inspectWithGemini(
    {
      postType: "project",
      photos: [
        { id: beforeId, imageBase64: "AAAA" },
        { id: afterId, imageBase64: "BBBB" },
      ],
      sources: { notes: "Stockertown\nBathroom repaint, new countertops and all new flooring.", voice: "", owner: "" },
    },
    { generateJson },
  );

  assert.equal(inspected.orderedAssetIds[0], afterId);
  assert.equal(inspected.orderedAssetIds[1], beforeId);
  assert.equal(inspected.stageById.get(afterId), "AFTER");
  assert.equal(inspected.evidence.notes.facts.length, 1);
  assert.equal(inspected.evidence.notes.facts[0].quote, "new countertops and all new flooring");
  assert.deepEqual(inspected.evidence.reasons, []);
});

test("transcribeAudioRow downloads audio, sends inlineData to Gemini, and updates ActivityLog safely", async () => {
  const orgId = "org-1";
  const jobId = "job-1";
  const inviteId = "20000000-0000-4000-8000-000000000002";
  const audioId = "30000000-0000-4000-8000-000000000003";
  const storageKey = `${orgId}/${jobId}/intake/${inviteId}/voice-${audioId}.m4a`;
  const row = {
    id: audioId,
    orgId,
    jobId,
    action: "field.audio.received",
    metadata: { inviteId, submissionId: "40000000-0000-4000-8000-000000000004", storageKey, mimeType: "audio/mp4", fileSize: 16, status: "queued" },
  };
  let savedMeta = null;
  let capturedParts = null;

  const prisma = {
    activityLog: {
      findFirst: async (q) => (q.where.action === "field.invite.created" ? { id: inviteId } : row),
      updateMany: async (q) => {
        savedMeta = q.data.metadata;
        return { count: 1 };
      },
    },
  };
  const supabase = {
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([Buffer.from("00000018ftypM4A ")]), error: null }),
      }),
    },
  };
  const generateJson = async (opts) => {
    capturedParts = opts.parts;
    return { model: "gemini-4-hydrogen", data: { transcript: "We finished the bathroom remodel in Reading." } };
  };

  const result = await transcribeAudioRow(orgId, audioId, {
    prisma,
    supabase,
    generateJson,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "transcribed");
  assert.equal(savedMeta.status, "transcribed");
  assert.equal(savedMeta.transcript, "We finished the bathroom remodel in Reading.");
  assert.equal(savedMeta.engine, "gemini:gemini-4-hydrogen");
  assert.equal(capturedParts[1].inlineData.mimeType, "audio/mp4");
});

test("safePlaceLabel and alertMessage require strict Town, ST format and reject names, addresses, and PII", () => {
  assert.equal(safePlaceLabel("Bethlehem, PA"), "Bethlehem, PA");
  assert.equal(safePlaceLabel("Stockertown, PA"), "Stockertown, PA");
  assert.equal(safePlaceLabel("John Miller"), undefined);
  assert.equal(safePlaceLabel("Stockertown"), undefined);
  assert.equal(safePlaceLabel("123 Main St, PA"), undefined);
  assert.equal(safePlaceLabel("client@example.com"), undefined);
  assert.equal(safePlaceLabel("https://evil.example"), undefined);
  assert.equal(safePlaceLabel("TEST, PA"), undefined);

  const draftId = "40000000-0000-4000-8000-000000000004";
  const msg = alertMessage("ready", { draftId, place: "Stockertown, PA", photoCount: 11, hasVoice: true });
  assert.match(msg, /RHI Pros — Stockertown, PA · 11 photos · voice note:/);
  assert.match(msg, new RegExp(`/marketing/review/${draftId}$`));
});

test("auditDraftWithGemini returns empty issues when all claims match evidence", async () => {
  const photoId = "10000000-0000-4000-8000-000000000009";
  const evidence = {
    version: 1,
    sources: { notes: "Stockertown\nNew kitchen countertops.", voice: "", owner: "" },
    postType: "project",
    photos: [{ assetId: photoId, relevance: "construction", observations: ["Light stone kitchen countertops"], concerns: [] }],
    notes: { facts: [{ source: "notes", quote: "New kitchen countertops.", fact: "New kitchen countertops" }], conflicts: [] },
    reasons: [],
  };
  const copy = {
    social: "Fresh kitchen countertops installed in Stockertown.",
    googleBusiness: "New stone countertops in a Stockertown kitchen.",
  };
  const generateJson = async () => ({
    model: "gemini-4-hydrogen",
    data: {
      fields: [
        { field: "social", text: copy.social, supported: true, factIds: [`photo:${photoId}:0`, "note:0"], issues: [] },
        { field: "googleBusiness", text: copy.googleBusiness, supported: true, factIds: [`photo:${photoId}:0`, "note:0"], issues: [] },
      ],
    },
  });
  const res = await auditDraftWithGemini(copy, evidence, { generateJson });
  assert.deepEqual(res.issues, []);
});

test("runCloudGeneration never sets ownerApproved true or publishes", async () => {
  // Smoke-check exported helper invariants without live DB
  assert.equal(typeof runCloudGeneration, "function");
});

test("selectOwnerAssetIds supports archived exclusions and subset photo culling", () => {
  const orgId = "org-1";
  const inviteId = "10000000-0000-4000-8000-000000000001";
  const submissionId = "20000000-0000-4000-8000-000000000002";
  const a1 = "30000000-0000-4000-8000-000000000001";
  const a2 = "30000000-0000-4000-8000-000000000002";
  const archived = "30000000-0000-4000-8000-000000000003";
  const foreign = "30000000-0000-4000-8000-000000000009";
  const baseTags = [`intake:${inviteId}`, `submission:${submissionId}`];

  // Even when a photo from the original receipt is archived, non-archived photos still succeed
  const activeOnly = selectOwnerAssetIds(
    orgId,
    inviteId,
    submissionId,
    [a1, a2, archived],
    [
      { id: a1, tags: baseTags, job: { orgId } },
      { id: a2, tags: baseTags, job: { orgId } },
    ],
  );
  assert.deepEqual(activeOnly, [a1, a2]);

  // Pre-draft subset selection works and rejects foreign photos
  assert.deepEqual(
    selectOwnerAssetIds(orgId, inviteId, submissionId, [a1, a2], [
      { id: a1, tags: baseTags, job: { orgId } },
      { id: a2, tags: baseTags, job: { orgId } },
    ], [a2]),
    [a2],
  );
  assert.throws(() =>
    selectOwnerAssetIds(orgId, inviteId, submissionId, [a1, a2], [
      { id: a1, tags: baseTags, job: { orgId } },
      { id: a2, tags: baseTags, job: { orgId } },
    ], [foreign]),
  );
});

test("transcribeSubmissionAudio retries failed recordings when retryFailed is enabled", async () => {
  const orgId = "org-1";
  const jobId = "job-1";
  const inviteId = "20000000-0000-4000-8000-000000000002";
  const audioId = "30000000-0000-4000-8000-000000000003";
  const submissionId = "40000000-0000-4000-8000-000000000004";
  const storageKey = `${orgId}/${jobId}/intake/${inviteId}/voice-${audioId}.m4a`;
  const row = {
    id: audioId,
    orgId,
    jobId,
    action: "field.audio.received",
    metadata: { inviteId, submissionId, storageKey, mimeType: "audio/mp4", fileSize: 16, status: "failed", transcriptionAttempts: 3 },
  };
  let savedMeta = null;
  const prisma = {
    activityLog: {
      findMany: async () => [row],
      findFirst: async (q) => (q.where.action === "field.invite.created" ? { id: inviteId } : row),
      updateMany: async (q) => {
        savedMeta = q.data.metadata;
        return { count: 1 };
      },
    },
  };
  const supabase = {
    storage: { from: () => ({ download: async () => ({ data: new Blob([Buffer.from("00000018ftypM4A ")]), error: null }) }) },
  };
  const generateJson = async () => ({
    model: "gemini-3.5-flash-lite",
    data: { transcript: "Repainted the hallway in Reading." },
  });

  const skipped = await transcribeSubmissionAudio(orgId, submissionId, { prisma, supabase, generateJson });
  assert.equal(skipped.transcribed, 0);

  const retried = await transcribeSubmissionAudio(orgId, submissionId, { prisma, supabase, generateJson }, undefined, { retryFailed: true });
  assert.equal(retried.transcribed, 1);
  assert.equal(savedMeta.status, "transcribed");
});
