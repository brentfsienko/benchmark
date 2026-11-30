/**
 * Free, on-device bench check for the add-a-bench photo.
 *
 * Runs COCO-SSD (an open-source object detector whose 80 classes include
 * "bench") in the browser with TensorFlow.js. No account, key or server call;
 * the model files (~5MB) download once from Google's tfjs-models bucket and
 * are then cached by the browser. Because it runs on the visitor's device it
 * keeps honest people honest; it is not tamper-proof.
 */

/** Lowest detector confidence that counts as "there's a bench in this photo". */
export const BENCH_MIN_SCORE = 0.4;

export type Detection = { class: string; score: number };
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

type CocoModel = { detect: (img: HTMLImageElement, maxBoxes?: number, minScore?: number) => Promise<Detection[]> };

let modelPromise: Promise<CocoModel> | null = null;

/** Load TensorFlow.js and the detector on first use only, so explore stays light. */
function loadModel(): Promise<CocoModel> {
  modelPromise ??= (async () => {
    const tf = await import("@tensorflow/tfjs-core");
    await import("@tensorflow/tfjs-converter");
    await import("@tensorflow/tfjs-backend-cpu");
    await import("@tensorflow/tfjs-backend-webgl");
    // WebGL is much faster; fall back to the CPU on devices without it.
    try {
      await tf.setBackend("webgl");
    } catch {
      await tf.setBackend("cpu");
    }
    await tf.ready();
    const cocoSsd = await import("@tensorflow-models/coco-ssd");
    return cocoSsd.load({ base: "lite_mobilenet_v2" }) as Promise<CocoModel>;
  })().catch((err) => {
    modelPromise = null; // let the next photo try again
    throw err;
  });
  return modelPromise;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("couldn't read that photo"));
    img.src = src;
  });
}

/** Check a photo (data URL) for a bench, on this device. */
export async function detectBenchInPhoto(dataUrl: string): Promise<BenchVerdict> {
  const [model, img] = await Promise.all([loadModel(), loadImage(dataUrl)]);
  const detections = await model.detect(img, 20, 0.2);
  return benchVerdict(detections);
}
