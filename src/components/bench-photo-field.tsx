"use client";

import { ChangeEvent, useCallback, useRef, useState } from "react";
import { checkBenchPhoto } from "@/src/lib/api";
import { optimizePhotoForUpload } from "@/src/lib/optimize-photo";

export type BenchPhotoState =
  | { status: "empty" }
  | { status: "preparing" }
  | { status: "checking"; photo: string }
  | { status: "bench"; photo: string; reason: string; token: string | null }
  | { status: "not-bench"; photo: string; reason: string }
  /** The check itself failed. Submitting still works: the server checks again. */
  | { status: "error"; photo: string | null; message: string };

/**
 * Holds the bench photo for the add-a-bench forms. Picking a photo starts the
 * bench check right away, so it runs while the rest of the form gets filled in;
 * `settle()` waits for it on submit if it's still going.
 */
export function useBenchPhoto() {
  const [state, setState] = useState<BenchPhotoState>({ status: "empty" });
  const latestRun = useRef<Promise<BenchPhotoState> | null>(null);

  const pick = useCallback(async (file: File) => {
    setState({ status: "preparing" });
    let run: Promise<BenchPhotoState> | null = null;
    const isLatest = () => latestRun.current === run;
    run = (async (): Promise<BenchPhotoState> => {
      let photo: string;
      try {
        photo = await optimizePhotoForUpload(file);
      } catch (err) {
        return {
          status: "error",
          photo: null,
          message: err instanceof Error ? err.message.toLowerCase() : "couldn't read that photo"
        };
      }
      if (isLatest()) setState({ status: "checking", photo });
      try {
        const result = await checkBenchPhoto(photo);
        return result.isBench
          ? { status: "bench", photo, reason: result.reason, token: result.token }
          : { status: "not-bench", photo, reason: result.reason };
      } catch (err) {
        return {
          status: "error",
          photo,
          message: err instanceof Error ? err.message : "couldn't check the photo"
        };
      }
    })();
    latestRun.current = run;
    const final = await run;
    if (isLatest()) setState(final);
  }, []);

  const clear = useCallback(() => {
    latestRun.current = null;
    setState({ status: "empty" });
  }, []);

  const settle = useCallback(
    (): Promise<BenchPhotoState> => latestRun.current ?? Promise.resolve({ status: "empty" }),
    []
  );

  return { state, pick, clear, settle };
}

function CameraIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function statusLine(state: BenchPhotoState): { text: string; detail?: string; tone: "muted" | "good" | "bad" } | null {
  switch (state.status) {
    case "preparing":
      return { text: "getting your photo ready…", tone: "muted" };
    case "checking":
      return { text: "checking that it's a bench…", detail: "keep filling in the rest while we look", tone: "muted" };
    case "bench":
      return { text: "✓ looks like a bench", detail: state.reason, tone: "good" };
    case "not-bench":
      return { text: "that doesn't look like a bench", detail: `${state.reason}. try another photo`, tone: "bad" };
    case "error":
      return {
        text: state.photo ? "we couldn't check this photo yet" : state.message,
        detail: state.photo ? "you can still submit and we'll check it then" : "try another photo",
        tone: state.photo ? "muted" : "bad"
      };
    default:
      return null;
  }
}

export function BenchPhotoField({
  state,
  onPick,
  onClear,
  camera = false
}: {
  state: BenchPhotoState;
  onPick: (file: File) => void;
  onClear: () => void;
  /** Open the rear camera on phones, for a photo taken at the bench right now. */
  camera?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const photo = "photo" in state ? state.photo : null;
  const line = statusLine(state);

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) onPick(file);
  };

  const toneColor =
    line?.tone === "good" ? "var(--accent)" : line?.tone === "bad" ? "var(--danger)" : "var(--text-secondary)";

  return (
    <div>
      <span style={{ display: "block", marginBottom: 4 }}>photo of the bench</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        onChange={onChange}
        style={{ display: "none" }}
      />
      {photo ? (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo}
            alt="your bench photo"
            style={{
              width: 88,
              height: 88,
              objectFit: "cover",
              borderRadius: "var(--radius)",
              border: "1px solid var(--border)",
              flexShrink: 0,
              opacity: state.status === "checking" ? 0.75 : 1
            }}
          />
          <div style={{ minWidth: 0, fontSize: 13 }}>
            {line && (
              <p aria-live="polite" style={{ margin: 0, fontWeight: 600, color: toneColor }}>
                {line.text}
              </p>
            )}
            {line?.detail && (
              <p className="muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
                {line.detail}
              </p>
            )}
            <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                style={{ border: "none", background: "none", padding: 0, color: "var(--accent)", fontFamily: "inherit", fontSize: 13, cursor: "pointer" }}
              >
                change photo
              </button>
              <button
                type="button"
                onClick={onClear}
                style={{ border: "none", background: "none", padding: 0, color: "var(--text-secondary)", fontFamily: "inherit", fontSize: 13, cursor: "pointer" }}
              >
                remove
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={state.status === "preparing"}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: "18px 12px",
              borderRadius: "var(--radius)",
              border: "1.5px dashed var(--border)",
              background: "transparent",
              color: "var(--text-secondary)",
              fontFamily: "inherit",
              fontSize: 14,
              cursor: state.status === "preparing" ? "wait" : "pointer"
            }}
          >
            <CameraIcon />
            {state.status === "preparing"
              ? "getting your photo ready…"
              : camera
                ? "take a photo of the bench"
                : "add a photo of the bench"}
          </button>
          {state.status === "error" && (
            <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--danger)" }}>{state.message}</p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * On submit: waits for the photo check if it's still running, then says
 * whether the form can go ahead (and with which photo and token).
 */
export async function readyBenchPhoto(
  settle: () => Promise<BenchPhotoState>
): Promise<{ ok: true; photo: string; token: string | null } | { ok: false; message: string }> {
  const final = await settle();
  switch (final.status) {
    case "bench":
      return { ok: true, photo: final.photo, token: final.token };
    case "not-bench":
      return { ok: false, message: "that photo doesn't look like a bench. try another one" };
    case "error":
      return final.photo
        ? { ok: true, photo: final.photo, token: null }
        : { ok: false, message: final.message };
    default:
      return { ok: false, message: "add a photo of the bench first" };
  }
}
