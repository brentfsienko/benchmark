import { describe, expect, it } from "vitest";
import { parsePhotoDataUrl } from "./bench-photo";
import { MAX_PHOTO_BASE64_CHARS } from "./photo-limits";

describe("parsePhotoDataUrl", () => {
  it("accepts an image data URL", () => {
    const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
    expect(parsePhotoDataUrl(jpeg)).toEqual({ dataUrl: jpeg, mediaType: "image/jpeg" });
  });

  it("rejects non-images, malformed data and oversized photos", () => {
    expect(parsePhotoDataUrl(undefined)).toBeNull();
    expect(parsePhotoDataUrl("https://example.com/bench.jpg")).toBeNull();
    expect(parsePhotoDataUrl("data:text/html;base64,PGgxPg==")).toBeNull();
    expect(parsePhotoDataUrl("data:image/jpeg;base64,not base64!")).toBeNull();
    expect(parsePhotoDataUrl("data:image/jpeg;base64," + "A".repeat(MAX_PHOTO_BASE64_CHARS))).toBeNull();
  });
});
