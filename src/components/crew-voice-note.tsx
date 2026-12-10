"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type CrewVoiceNote = { id: string; mimeType: string; dataUrl: string };

const MAX_SECONDS = 90;
const METER_BARS = 12;

function formatElapsed(seconds: number) {
  const clamped = Math.max(0, Math.min(MAX_SECONDS, Math.floor(seconds)));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function CrewVoiceRecorder({
  value,
  onChange,
  disabled,
  onRecordingChange,
  children,
}: {
  value?: CrewVoiceNote | null;
  onChange: (voice: CrewVoiceNote | null) => void;
  disabled: boolean;
  onRecordingChange: (recording: boolean) => void;
  children?: ReactNode;
}) {
  const [recording, setRecording] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clock = useRef<ReturnType<typeof setInterval> | null>(null);
  const raf = useRef<number | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const active = useRef(true);
  const starting = useRef(false);

  function stopTelemetry() {
    if (clock.current && typeof clearInterval === "function") {
      clearInterval(clock.current);
      clock.current = null;
    }
    if (raf.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(raf.current);
      raf.current = null;
    }
    if (audioCtx.current) {
      const ctx = audioCtx.current;
      audioCtx.current = null;
      void ctx.close().catch(() => undefined);
    }
    if (active.current) setLevel(0);
  }

  function startTelemetry(media: MediaStream) {
    const startedAt = Date.now();
    if (active.current) setElapsed(0);
    if (typeof setInterval === "function") {
      clock.current = setInterval(() => {
        if (active.current) setElapsed(Math.min(MAX_SECONDS, (Date.now() - startedAt) / 1000));
      }, 250);
    }
    try {
      const win = typeof window !== "undefined" ? (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }) : null;
      const Ctor = win?.AudioContext ?? win?.webkitAudioContext;
      if (!Ctor || typeof requestAnimationFrame !== "function") return;
      const ctx = new Ctor();
      audioCtx.current = ctx;
      const source = ctx.createMediaStreamSource(media);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const sampleLoop = () => {
        if (!active.current || !audioCtx.current) return;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) {
          const centered = (samples[i] - 128) / 128;
          sum += centered * centered;
        }
        const rms = Math.sqrt(sum / samples.length);
        const normalized = Math.min(1, Math.max(0.06, rms * 4.5));
        setLevel(normalized);
        raf.current = requestAnimationFrame(sampleLoop);
      };
      raf.current = requestAnimationFrame(sampleLoop);
    } catch {
      // Fall back gracefully to timer + pulsing dot if Safari restricts AudioContext.
    }
  }

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (timer.current) clearTimeout(timer.current);
      stopTelemetry();
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function start() {
    if (disabled || starting.current) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("Recording is unavailable in this browser. Open this link in Safari, or use the microphone on your keyboard below.");
      return;
    }
    starting.current = true;
    setRequesting(true);
    onRecordingChange(true);
    let media: MediaStream | undefined;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) {
        media?.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      const mimeType = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((type) => MediaRecorder.isTypeSupported(type));
      const next = new MediaRecorder(media, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 });
      recorder.current = next;
      const chunks: Blob[] = [];
      next.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      next.onerror = () => {
        stopTelemetry();
        if (active.current) {
          setError("Recording stopped. Please record your note again.");
          setRecording(false);
          onRecordingChange(false);
        }
        media?.getTracks().forEach((track) => track.stop());
      };
      next.onstop = () => {
        if (timer.current) clearTimeout(timer.current);
        stopTelemetry();
        media?.getTracks().forEach((track) => track.stop());
        if (!active.current) return;
        const blob = new Blob(chunks, { type: next.mimeType || mimeType || "audio/mp4" });
        if (!blob.size || blob.size > 2 * 1024 * 1024) {
          setRecording(false);
          onRecordingChange(false);
          setError("Keep the voice note under 90 seconds, then try again.");
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (active.current) {
            onChange({ id: crypto.randomUUID(), mimeType: blob.type.split(";")[0], dataUrl: String(reader.result) });
            setRecording(false);
            onRecordingChange(false);
          }
        };
        reader.onerror = () => {
          if (active.current) {
            setError("Could not save the recording. Please try again.");
            setRecording(false);
            onRecordingChange(false);
          }
        };
        reader.readAsDataURL(blob);
      };
      next.start();
      setRecording(true);
      onRecordingChange(true);
      startTelemetry(media);
      timer.current = setTimeout(() => {
        if (next.state === "recording") next.stop();
      }, MAX_SECONDS * 1000);
    } catch {
      stopTelemetry();
      media?.getTracks().forEach((track) => track.stop());
      if (active.current) {
        setRecording(false);
        onRecordingChange(false);
        setError("Allow microphone access to record your note. You can also dictate with your keyboard microphone below.");
      }
    } finally {
      starting.current = false;
      if (active.current) setRequesting(false);
    }
  }

  return (
    <section className="space-y-3">
      <button
        type="button"
        disabled={disabled || requesting}
        onClick={() => (recording ? recorder.current?.stop() : void start())}
        className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-colors disabled:opacity-50 ${
          recording ? "bg-red-600 text-white" : "bg-stone-900 text-white hover:bg-stone-800"
        }`}
      >
        {recording ? (
          <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 fill-current" aria-hidden="true">
            <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="2" width="6" height="11" rx="3" />
            <path d="M5 10a7 7 0 0 0 14 0" />
            <line x1="12" x2="12" y1="17" y2="21" />
          </svg>
        )}
        <span>{requesting ? "Opening microphone…" : recording ? `Stop recording (${formatElapsed(elapsed)})` : value ? "Re-record voice note" : "Record voice note"}</span>
      </button>
      {recording ? (
        <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-3">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-red-800">
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" aria-hidden="true" />
              Listening… describe job & town
            </span>
            <span className="tabular-nums">{formatElapsed(elapsed)} / 1:30</span>
          </div>
          <div className="mt-2.5 flex h-7 items-end gap-1" aria-hidden="true">
            {Array.from({ length: METER_BARS }, (_, index) => {
              const weight = 0.45 + 0.55 * Math.sin(((index + 1) / (METER_BARS + 1)) * Math.PI);
              const pct = Math.max(14, Math.min(100, Math.round((level || 0.18) * weight * 100)));
              return (
                <span
                  key={index}
                  className="flex-1 rounded-full bg-red-600 transition-[height] duration-75"
                  style={{ height: `${pct}%` }}
                />
              );
            })}
          </div>
        </div>
      ) : null}
      {value && !recording ? (
        <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
          <audio controls src={value.dataUrl} className="w-full" />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs text-stone-500">Voice note attached · transcribes automatically</span>
            <button type="button" disabled={disabled} onClick={() => onChange(null)} className="text-xs font-medium text-stone-600 underline">
              Remove
            </button>
          </div>
        </div>
      ) : null}
      {children}
      {error ? <p role="alert" className="text-xs text-red-700">{error}</p> : null}
    </section>
  );
}
