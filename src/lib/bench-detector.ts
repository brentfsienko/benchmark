/**
 * Free, on-device bench check for the add-a-bench photo.
 *
 * Runs COCO-SSD (an open-source object detector whose 80 classes include
 * "bench") in the browser with TensorFlow.js. No account, key or server call;
 * the model files (~5MB) download once from Google's tfjs-models bucket and
 * are then cached by the browser. The model runs in a Web Worker
 * (bench-detector.worker.ts) so the form stays responsive. Because it runs on
 * the visitor's device it keeps honest people honest; it is not tamper-proof.
 */

import type { Detection } from "./bench-detector-model";

export type { Detection };

/** Lowest detector confidence that counts as "there's a bench in this photo". */
export const BENCH_MIN_SCORE = 0.4;

export type BenchVerdict = { isBench: boolean; reason: string };

/** Turn the detector's guesses into a yes/no with a short, lowercase reason for the uploader. */
export function benchVerdict(detections: Detection[]): BenchVerdict {
  const bench = detections
    .filter((d) => d.class === "bench")
    .reduce((best, d) => Math.max(best, d.score), 0);
  if (bench >= BENCH_MIN_SCORE) {
    return { isBench: true, reason: "we spotted a bench in your photo" };
  }
  const other = detections
    .filter((d) => d.class !== "bench" && d.class !== "person" && d.score >= 0.5)
    .sort((a, b) => b.score - a.score)[0];
  return {
    isBench: false,
    reason: other
      ? `we couldn't spot a bench. this looks more like a ${other.class}`
      : "we couldn't spot a bench in this photo"
  };
}

/** Longest edge the photo is checked at: the same size it is uploaded at. Shrinking further (e.g. 640px) made the detector miss real benches. */
const DETECT_MAX_EDGE = 1280;
/** Give up (and let the user retry) rather than leave the form waiting forever. */
export const BENCH_CHECK_TIMEOUT_MS = 20_000;

type WorkerReply = { id: number; ok: true; detections?: Detection[] } | { id: number; ok: false; error: string };

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, { resolve: (r: WorkerReply) => void }>();

function getWorker(): Worker | null {
  if (workerBroken || typeof window === "undefined" || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./bench-detector.worker.ts", import.meta.url));
      worker.onmessage = (e: MessageEvent<WorkerReply>) => {
        pending.get(e.data.id)?.resolve(e.data);
        pending.delete(e.data.id);
      };
      worker.onerror = () => {
        // A worker that can't start (old browser, blocked script): fall back to the page.
        workerBroken = true;
        worker = null;
        for (const [id, p] of pending) p.resolve({ id, ok: false, error: "worker failed" });
        pending.clear();
      };
    } catch {
      workerBroken = true;
      return null;
    }
  }
  return worker;
}

function askWorker(
  w: Worker,
  msg: { type: "load" } | { type: "detect"; width: number; height: number; pixels: ArrayBuffer }
): Promise<WorkerReply> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, { resolve });
    if (msg.type === "detect") w.postMessage({ id, ...msg }, [msg.pixels]);
    else w.postMessage({ id, ...msg });
  });
}

/**
 * Start downloading and warming up the detector (about 5MB, cached after the first time)
 * before a photo is picked, so the check itself is quick. Safe to call repeatedly.
 */
export function warmBenchDetector(): void {
  const w = getWorker();
  if (w) void askWorker(w, { type: "load" });
  else if (typeof window !== "undefined") {
    void import("./bench-detector-model").then((m) => m.loadCocoModel()).catch(() => {});
  }
}

/** Decode a data URL and shrink it to at most DETECT_MAX_EDGE on its longest side. */
async function toSmallImageData(dataUrl: string): Promise<ImageData> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("couldn't read that photo"));
    el.src = dataUrl;
  });
  const scale = Math.min(1, DETECT_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) throw new Error("couldn't read that photo");
  ctx2d.drawImage(img, 0, 0, width, height);
  return ctx2d.getImageData(0, 0, width, height);
}

async function detect(dataUrl: string): Promise<Detection[]> {
  const w = getWorker();
  if (w) {
    // The pixels are handed to the worker (transferred), so this copy can't be reused below.
    const image = await toSmallImageData(dataUrl);
    const reply = await askWorker(w, {
      type: "detect",
      width: image.width,
      height: image.height,
      pixels: image.data.buffer
    });
    if (reply.ok) return reply.detections ?? [];
    if (!workerBroken) throw new Error(reply.error);
    // The worker died mid-check: retry once in the page.
  }
  const [image, { loadCocoModel }] = await Promise.all([
    toSmallImageData(dataUrl),
    import("./bench-detector-model")
  ]);
  const model = await loadCocoModel();
  return model.detect(image, 20, 0.2);
}

/** Check a photo (data URL) for a bench, on this device, off the main thread where possible. */
export async function detectBenchInPhoto(dataUrl: string): Promise<BenchVerdict> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the bench check took too long")), BENCH_CHECK_TIMEOUT_MS);
  });
  try {
    return benchVerdict(await Promise.race([detect(dataUrl), timeout]));
  } finally {
    clearTimeout(timer);
  }
}
