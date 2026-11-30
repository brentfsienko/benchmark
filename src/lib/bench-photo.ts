import { MAX_PHOTO_BASE64_CHARS } from "./photo-limits";

/** A bench photo as sent by the add-a-bench form: an image data URL. */

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type ImageMediaType = (typeof IMAGE_TYPES)[number];

export type ParsedPhoto = {
  dataUrl: string;
  mediaType: ImageMediaType;
};

const DATA_URL = /^data:(image\/(?:jpeg|png|webp|gif));base64,[A-Za-z0-9+/]+={0,2}$/;

export function parsePhotoDataUrl(value: unknown): ParsedPhoto | null {
  if (typeof value !== "string" || value.length > MAX_PHOTO_BASE64_CHARS) return null;
  const match = DATA_URL.exec(value);
  if (!match) return null;
  return { dataUrl: value, mediaType: match[1] as ImageMediaType };
}
