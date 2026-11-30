import { NextRequest } from "next/server";
import { jsonData, jsonError } from "@/src/lib/api-response";
import { createSupabaseServer, hasSupabase } from "@/src/lib/supabase";
import { getRequestActor } from "@/src/lib/request-auth";
import { checkAddLocation, parseBenchSubmission, USER_DAILY_BENCH_LIMIT } from "@/src/lib/bench-submission";
import {
  PhotoCheckUnavailableError,
  checkBenchPhoto,
  parsePhotoDataUrl,
  verifyPhotoCheck
} from "@/src/lib/bench-photo-check";
import type { Bench } from "@/src/lib/types";

const DEFAULT_USER_ID = "user-1";

// Room for the photo check when it wasn't already done ahead of time.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!hasSupabase()) {
    return jsonError("Database not configured", "internal_error", 503);
  }
  // Any signed-in user may add a bench; admins can also set scores and tags.
  const actor = await getRequestActor();
  if (!actor) {
    return jsonError("Sign in to add a bench", "unauthorized", 401);
  }
  if (!actor.isAdmin && !actor.profileId) {
    return jsonError("Finish setting up your profile to add benches", "forbidden", 403);
  }
  try {
    const body = await request.json();
    const parsed = parseBenchSubmission(body, { isAdmin: actor.isAdmin });
    if (!parsed.ok) return jsonError(parsed.error, "validation_error", 422);
    const submission = parsed.value;

    // Non-admins must be standing at the bench and send a photo of it. Admins can add remotely.
    const hasPhoto = body?.photo != null && body.photo !== "";
    const photo = hasPhoto ? parsePhotoDataUrl(body.photo) : null;
    if (hasPhoto && !photo) {
      return jsonError("the photo must be a jpeg, png, webp or gif under 750KB", "validation_error", 422);
    }
    if (!actor.isAdmin) {
      const location = checkAddLocation(
        { latitude: submission.latitude, longitude: submission.longitude },
        body?.userLatitude,
        body?.userLongitude
      );
      if (!location.ok) {
        return jsonError(location.message, location.code, location.code === "too_far" ? 403 : 422);
      }
      if (!photo) return jsonError("add a photo of the bench", "photo_required", 422);
    }

    const supabase = createSupabaseServer();

    if (!actor.isAdmin) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { count, error: countError } = await supabase
        .from("benches")
        .select("id", { count: "exact", head: true })
        .eq("created_by_user_id", actor.profileId)
        .gte("created_at", since);
      if (countError) {
        console.error("bench daily limit check error:", countError);
        return jsonError("Unable to create bench", "internal_error", 500);
      }
      if ((count ?? 0) >= USER_DAILY_BENCH_LIMIT) {
        return jsonError(
          `You can add up to ${USER_DAILY_BENCH_LIMIT} benches a day. Try again tomorrow.`,
          "rate_limited",
          429
        );
      }
    }

    if (photo) {
      const ownerId = actor.profileId ?? actor.authUserId;
      // Skip a second check when this exact photo already passed for this person.
      if (!verifyPhotoCheck(body.photoCheckToken, photo.hash, ownerId)) {
        let verdict;
        try {
          verdict = await checkBenchPhoto(photo);
        } catch (err) {
          if (!(err instanceof PhotoCheckUnavailableError)) throw err;
          console.error("bench photo check unavailable:", err.message);
          return jsonError(
            "we couldn't check your photo just now, so the bench wasn't added. try again in a minute",
            "photo_check_unavailable",
            503
          );
        }
        if (!verdict.isBench) {
          return jsonError(
            `that photo doesn't look like a bench (${verdict.reason}), so it wasn't added`,
            "photo_not_bench",
            422
          );
        }
      }
    }

    const id = `bench-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const { data: rows, error } = await supabase.rpc("insert_bench", {
      p_id: id,
      p_name: submission.name,
      p_neighborhood: submission.neighborhood,
      p_bench_type: submission.type,
      p_description: submission.description,
      p_view_score: submission.viewScore,
      p_remoteness_score: submission.remotenessScore,
      p_popularity_score: submission.popularityScore,
      p_average_rating: submission.averageRating,
      p_lat: submission.latitude,
      p_lng: submission.longitude,
      p_created_by_user_id: actor.profileId ?? DEFAULT_USER_ID,
      p_tags: submission.tags
    });

    if (error) {
      console.error("insert_bench error:", error);
      return jsonError("Unable to create bench", "internal_error", 500);
    }

    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) return jsonError("Unable to create bench", "internal_error", 500);

    const photoUrls = photo ? [photo.dataUrl] : [];
    if (photo) {
      const { error: photoError } = await supabase.from("benches").update({ photo_urls: photoUrls }).eq("id", id);
      if (photoError) {
        // A user bench must come with its photo; don't leave it half-added.
        console.error("bench photo save error:", photoError);
        if (!actor.isAdmin) await supabase.rpc("delete_bench", { p_id: id });
        return jsonError("Unable to save the bench photo", "internal_error", 500);
      }
    }

    const bench: Bench = {
      id: String(row.id),
      name: String(row.name),
      neighborhood: String(row.neighborhood),
      type: String(row.bench_type),
      description: String(row.description ?? ""),
      viewScore: Number(row.view_score),
      remotenessScore: Number(row.remoteness_score),
      popularityScore: Number(row.popularity_score),
      averageRating: Number(row.average_rating),
      distanceMeters: 0,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      tags: submission.tags,
      photoUrls
    };
    return jsonData(bench, 201);
  } catch (err) {
    console.error("benches POST error:", err);
    return jsonError("Invalid payload", "invalid_payload", 400);
  }
}
