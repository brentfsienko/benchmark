/// <reference lib="webworker" />
/**
 * Runs the bench detector off the main thread so the add-a-bench form stays
 * responsive while the model loads and looks at the photo.
 *
 * In:  { id, type: "load" } | { id, type: "detect", width, height, pixels: ArrayBuffer }
 * Out: { id, ok: true, detections? } | { id, ok: false, error }
 */
import { loadCocoModel } from "./bench-detector-model";

type Request =
  | { id: number; type: "load" }
  | { id: number; type: "detect"; width: number; height: number; pixels: ArrayBuffer };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<Request>) => {
  const req = event.data;
  try {
    const model = await loadCocoModel();
    if (req.type === "load") {
      ctx.postMessage({ id: req.id, ok: true });
      return;
    }
    const image = new ImageData(new Uint8ClampedArray(req.pixels), req.width, req.height);
    const detections = await model.detect(image, 20, 0.2);
    ctx.postMessage({
      id: req.id,
      ok: true,
      detections: detections.map((d) => ({ class: d.class, score: d.score }))
    });
  } catch (err) {
    ctx.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
