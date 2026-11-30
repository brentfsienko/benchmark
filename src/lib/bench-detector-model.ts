/**
 * Loads TensorFlow.js and the COCO-SSD detector. Shared by the background worker
 * (bench-detector.worker.ts) and the in-page fallback for browsers without workers.
 */

export type Detection = { class: string; score: number };
export type CocoModel = {
  detect: (input: ImageData, maxBoxes?: number, minScore?: number) => Promise<Detection[]>;
};

let modelPromise: Promise<CocoModel> | null = null;

export function loadCocoModel(): Promise<CocoModel> {
  modelPromise ??= (async () => {
    const tf = await import("@tensorflow/tfjs-core");
    await import("@tensorflow/tfjs-converter");
    await import("@tensorflow/tfjs-backend-cpu");
    await import("@tensorflow/tfjs-backend-webgl");
    // WebGL is far faster (in a worker it uses OffscreenCanvas). setBackend resolves
    // false rather than throwing when a backend can't start, so check the result.
    let ok = false;
    try {
      ok = await tf.setBackend("webgl");
    } catch {
      ok = false;
    }
    if (!ok) await tf.setBackend("cpu");
    await tf.ready();
    const cocoSsd = await import("@tensorflow-models/coco-ssd");
    const model = (await cocoSsd.load({ base: "lite_mobilenet_v2" })) as unknown as CocoModel;
    // Run once on a tiny blank image so shader compilation happens now, not on the user's photo.
    await model.detect(new ImageData(32, 32), 1, 0.5);
    return model;
  })().catch((err) => {
    modelPromise = null; // let the next attempt try again
    throw err;
  });
  return modelPromise;
}
