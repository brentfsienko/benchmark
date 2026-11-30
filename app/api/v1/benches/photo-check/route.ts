import { NextRequest } from "next/server";
import { jsonData, jsonError } from "@/src/lib/api-response";
import { getRequestActor } from "@/src/lib/request-auth";
import {
  PhotoCheckUnavailableError,
  checkBenchPhoto,
  parsePhotoDataUrl,
  signPhotoCheck
} from "@/src/lib/bench-photo-check";

export const maxDuration = 60;

/**
 * Checks a bench photo as soon as it's picked, so the result is usually ready
 * by the time the rest of the add-a-bench form is filled in. Adds nothing.
 */
export async function POST(request: NextRequest) {
  const actor = await getRequestActor();
  if (!actor) return jsonError("sign in to add a bench", "unauthorized", 401);

  const body = await request.json().catch(() => ({}));
  const photo = parsePhotoDataUrl(body.photo);
  if (!photo) {
    return jsonError("the photo must be a jpeg, png, webp or gif under 750KB", "validation_error", 422);
  }

  try {
    const verdict = await checkBenchPhoto(photo);
    const ownerId = actor.profileId ?? actor.authUserId;
    return jsonData({
      isBench: verdict.isBench,
      reason: verdict.reason,
      token: verdict.isBench ? signPhotoCheck(photo.hash, ownerId) : null
    });
  } catch (err) {
    if (!(err instanceof PhotoCheckUnavailableError)) throw err;
    console.error("bench photo check unavailable:", err.message);
    return jsonError(
      "we couldn't check your photo just now. try again in a minute",
      "photo_check_unavailable",
      503
    );
  }
}
