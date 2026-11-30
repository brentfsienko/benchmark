import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = { messages: { create } };
  }
}));

import {
  BENCH_PHOTO_MODEL,
  PhotoCheckUnavailableError,
  checkBenchPhoto,
  parsePhotoDataUrl,
  signPhotoCheck,
  verifyPhotoCheck
} from "./bench-photo-check";
import { MAX_PHOTO_BASE64_CHARS } from "./photo-limits";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";

function reply(json: unknown, stop_reason = "end_turn") {
  return { stop_reason, content: [{ type: "text", text: JSON.stringify(json) }] };
}

describe("parsePhotoDataUrl", () => {
  it("accepts an image data URL and hashes its payload", () => {
    const photo = parsePhotoDataUrl(JPEG);
    expect(photo?.mediaType).toBe("image/jpeg");
    expect(photo?.base64).toBe("/9j/4AAQSkZJRgABAQ==");
    expect(photo?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects non-images, malformed data and oversized photos", () => {
    expect(parsePhotoDataUrl(undefined)).toBeNull();
    expect(parsePhotoDataUrl("https://example.com/bench.jpg")).toBeNull();
    expect(parsePhotoDataUrl("data:text/html;base64,PGgxPg==")).toBeNull();
    expect(parsePhotoDataUrl("data:image/jpeg;base64,not base64!")).toBeNull();
    const huge = "data:image/jpeg;base64," + "A".repeat(MAX_PHOTO_BASE64_CHARS);
    expect(parsePhotoDataUrl(huge)).toBeNull();
  });
});

describe("photo check tokens", () => {
  const original = process.env.SUPABASE_SERVICE_ROLE_KEY;
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-secret";
  });
  afterEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = original;
  });

  it("verifies only for the same photo, the same person, before expiry", () => {
    const now = 1_700_000_000_000;
    const token = signPhotoCheck("hash-a", "user-1", now);
    expect(verifyPhotoCheck(token, "hash-a", "user-1", now + 1000)).toBe(true);
    expect(verifyPhotoCheck(token, "hash-b", "user-1", now + 1000)).toBe(false);
    expect(verifyPhotoCheck(token, "hash-a", "user-2", now + 1000)).toBe(false);
    expect(verifyPhotoCheck(token, "hash-a", "user-1", now + 2 * 60 * 60 * 1000)).toBe(false);
  });

  it("rejects tampered or missing tokens", () => {
    const now = Date.now();
    const token = signPhotoCheck("hash-a", "user-1", now)!;
    const [exp, mac] = token.split(".");
    expect(verifyPhotoCheck(`${Number(exp) + 99999}.${mac}`, "hash-a", "user-1", now)).toBe(false);
    expect(verifyPhotoCheck(`${exp}.${mac.slice(0, -2)}xx`, "hash-a", "user-1", now)).toBe(false);
    expect(verifyPhotoCheck(null, "hash-a", "user-1", now)).toBe(false);
    expect(verifyPhotoCheck("", "hash-a", "user-1", now)).toBe(false);
  });

  it("issues nothing when no secret is configured", () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(signPhotoCheck("hash-a", "user-1")).toBeNull();
    expect(verifyPhotoCheck("123.abc", "hash-a", "user-1")).toBe(false);
  });
});

describe("checkBenchPhoto", () => {
  const photo = parsePhotoDataUrl(JPEG)!;
  beforeEach(() => create.mockReset());

  it("sends the photo to the model and returns its verdict", async () => {
    create.mockResolvedValue(reply({ is_bench: true, reason: "a wooden park bench" }));
    await expect(checkBenchPhoto(photo)).resolves.toEqual({
      isBench: true,
      reason: "a wooden park bench"
    });
    const params = create.mock.calls[0][0];
    expect(params.model).toBe(BENCH_PHOTO_MODEL);
    expect(params.output_config.format.type).toBe("json_schema");
    expect(params.messages[0].content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: photo.base64 }
    });
  });

  it("passes on a 'not a bench' verdict", async () => {
    create.mockResolvedValue(reply({ is_bench: false, reason: "a single office chair" }));
    await expect(checkBenchPhoto(photo)).resolves.toEqual({
      isBench: false,
      reason: "a single office chair"
    });
  });

  it("treats a refusal as not a bench", async () => {
    create.mockResolvedValue({ stop_reason: "refusal", content: [] });
    await expect(checkBenchPhoto(photo)).resolves.toMatchObject({ isBench: false });
  });

  it("reports the check as unavailable when the API fails or answers oddly", async () => {
    create.mockRejectedValue(new Error("connection reset"));
    await expect(checkBenchPhoto(photo)).rejects.toBeInstanceOf(PhotoCheckUnavailableError);

    create.mockResolvedValue({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"is_be' }] });
    await expect(checkBenchPhoto(photo)).rejects.toBeInstanceOf(PhotoCheckUnavailableError);
  });
});
