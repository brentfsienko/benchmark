import { env, getApiBaseUrl } from "./env";
import { normalizeViewportBounds } from "./map-view";
import { buildMapTilerGeocodingUrl, parseMapTilerGeocoding, type PlaceResult } from "./places";
import type {
  ActivityItem,
  Bench,
  BenchPin,
  BenchReview,
  Challenge,
  FriendChallengeProgress,
  FollowRelationshipState,
  FollowRequests,
  LeaderboardEntry,
  ReviewComment,
  UserProfile,
  UserSearchResult,
  UserSummary
} from "./types";

type APIResponse<T> = {
  data: T;
};

export class APIError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Machine-readable error code from the API, e.g. "too_far" or "photo_not_bench". */
    readonly code?: string
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBaseUrl();
  const url = base ? `${base}${path.startsWith("/") ? "" : "/"}${path}` : path;
  const method = (init?.method ?? "GET").toUpperCase();
  // GETs respect Cache-Control from the API (pins/challenges/etc.). Mutations stay fresh.
  const cache: RequestCache =
    init?.cache ?? (method === "GET" ? "default" : "no-store");
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    },
    cache
  });
  if (!response.ok) {
    let message = "Request failed.";
    let code: string | undefined;
    try {
      const payload = (await response.json()) as { error?: { message?: string; code?: string } };
      message = payload.error?.message ?? message;
      code = payload.error?.code;
    } catch {
      // Intentionally ignore parse errors and keep generic message.
    }
    throw new APIError(response.status, message, code);
  }
  const payload = (await response.json()) as APIResponse<T>;
  return payload.data;
}

export type NearbyBenchFilters = {
  lat?: number;
  lng?: number;
  radiusMeters?: number;
  minRating?: number;
  minViewScore?: number;
  minRemotenessScore?: number;
  type?: string;
};

export async function listNearbyBenches(filters: NearbyBenchFilters): Promise<Bench[]> {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  });
  return request<Bench[]>(`/benches/nearby?${params.toString()}`);
}

export type BenchPinBounds = {
  sw_lat: number;
  sw_lng: number;
  ne_lat: number;
  ne_lng: number;
  zoom?: number;
};

export async function listBenchPins(
  bounds: BenchPinBounds,
  minRating?: number,
  init?: { signal?: AbortSignal }
): Promise<BenchPin[]> {
  const round4 = (n: number) => Math.round(n * 10000) / 10000;
  // Leaflet world views can emit lng outside ±180; normalize before the API.
  const b = normalizeViewportBounds(bounds);
  const params = new URLSearchParams({
    sw_lat: String(round4(b.sw_lat)),
    sw_lng: String(round4(b.sw_lng)),
    ne_lat: String(round4(b.ne_lat)),
    ne_lng: String(round4(b.ne_lng))
  });
  if (minRating !== undefined && minRating !== null) {
    params.set("minRating", String(minRating));
  }
  if (b.zoom !== undefined && b.zoom !== null) {
    params.set("zoom", String(Math.round(b.zoom)));
  }
  // Allow short CDN cache from the API; still bypasses local Next fetch cache for mutations via refresh.
  return request<BenchPin[]>(`/benches/pins?${params.toString()}`, {
    signal: init?.signal
  });
}

export function searchBenches(query: string, limit = 20): Promise<BenchPin[]> {
  const q = query.trim();
  if (q.length < 2) return Promise.resolve([]);
  const params = new URLSearchParams({ q, limit: String(limit) });
  return request<BenchPin[]>(`/benches/search?${params.toString()}`);
}

/**
 * Geocode a place name (city, neighborhood, address, park). `near` biases ranking toward
 * the current map view; it is rounded to ~10 km so the exact camera position never leaves.
 *
 * In the browser this calls MapTiler directly with the public tiles key, which MapTiler
 * accepts from the site's own origin. If that fails (no key, network, quota), it falls
 * back to the server route, which uses MAPTILER_GEOCODING_KEY.
 */
export async function searchPlaces(
  query: string,
  opts: { limit?: number; near?: { lat: number; lng: number } } = {}
): Promise<PlaceResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const limit = opts.limit ?? 5;
  const near = opts.near
    ? { lat: Number(opts.near.lat.toFixed(1)), lng: Number(opts.near.lng.toFixed(1)) }
    : undefined;

  const publicKey = process.env.NEXT_PUBLIC_MAPTILER_KEY ?? "";
  if (publicKey && typeof window !== "undefined") {
    try {
      const res = await fetch(buildMapTilerGeocodingUrl(q, publicKey, { limit, proximity: near }));
      if (res.ok) return parseMapTilerGeocoding(await res.json());
    } catch {
      // Fall through to the server route.
    }
  }

  const params = new URLSearchParams({ q, limit: String(limit) });
  if (near) {
    params.set("lat", String(near.lat));
    params.set("lng", String(near.lng));
  }
  return request<PlaceResult[]>(`/places/search?${params.toString()}`);
}

export function getBench(benchID: string): Promise<Bench> {
  return request<Bench>(`/benches/${benchID}`, { cache: "no-store" });
}

export type BenchSummary = { benchId: string; reviewCount: number; topPhoto: string | null };

export function getBenchSummaries(benchIds: string[]): Promise<BenchSummary[]> {
  if (benchIds.length === 0) return Promise.resolve([]);
  return request<BenchSummary[]>(`/benches/summaries?ids=${benchIds.join(",")}`);
}

export type BenchCard = {
  id: string;
  name: string;
  neighborhood: string;
  type: string;
  averageRating: number;
};

export function listBenchCards(benchIds: string[]): Promise<BenchCard[]> {
  if (benchIds.length === 0) return Promise.resolve([]);
  return request<BenchCard[]>(`/benches/cards?ids=${benchIds.join(",")}`);
}

export function listBenchReviews(
  benchID: string,
  options?: { lite?: boolean }
): Promise<BenchReview[]> {
  const suffix = options?.lite ? "?lite=1" : "";
  return request<BenchReview[]>(`/benches/${benchID}/reviews${suffix}`, { cache: "no-store" });
}

export type NewBenchPayload = Partial<Bench> & {
  /** JPEG/PNG data URL of the bench. Required unless you're an admin. */
  photo?: string;
  /** Token from checkBenchPhoto for this same photo, so it isn't checked twice. */
  photoCheckToken?: string | null;
  /** Where the person adding it is standing. Required unless you're an admin. */
  userLatitude?: number;
  userLongitude?: number;
};

export function createBench(payload: NewBenchPayload): Promise<Bench> {
  return request<Bench>("/benches", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export type BenchPhotoCheckResult = {
  isBench: boolean;
  reason: string;
  token: string | null;
};

/** Ask the server whether a photo shows a bench. Adds nothing to the map. */
export function checkBenchPhoto(photo: string): Promise<BenchPhotoCheckResult> {
  return request<BenchPhotoCheckResult>("/benches/photo-check", {
    method: "POST",
    body: JSON.stringify({ photo })
  });
}

export function updateBenchLocation(benchID: string, latitude: number, longitude: number): Promise<Bench> {
  return request<Bench>(`/benches/${benchID}`, {
    method: "PATCH",
    body: JSON.stringify({ latitude, longitude })
  });
}

export function updateBench(
  benchID: string,
  patch: { name?: string; description?: string; neighborhood?: string }
): Promise<Bench> {
  return request<Bench>(`/benches/${benchID}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export function deleteBench(benchID: string): Promise<{ id: string; name: string; deleted: boolean }> {
  return request<{ id: string; name: string; deleted: boolean }>(`/benches/${benchID}`, {
    method: "DELETE"
  });
}

export async function submitBenchmark(
  benchID: string,
  payload: {
    rating: number;
    body: string;
    photoBase64Items?: string[];
    userId?: string;
    latitude: number;
    longitude: number;
  }
): Promise<void> {
  const userId = payload.userId ?? env.currentUserID;
  await request<unknown>(`/benches/${benchID}/reviews`, {
    method: "POST",
    body: JSON.stringify({
      userId,
      rating: payload.rating,
      body: payload.body,
      photoBase64Items: payload.photoBase64Items ?? [],
      latitude: payload.latitude,
      longitude: payload.longitude
    })
  });
}

export function updateBenchmark(
  reviewId: string,
  payload: { rating?: number; body?: string; photoBase64Items?: string[] }
): Promise<BenchReview> {
  return request<BenchReview>(`/reviews/${reviewId}`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export function deleteBenchmark(reviewId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/reviews/${reviewId}`, { method: "DELETE" });
}

export function likeBenchmark(reviewId: string): Promise<{ liked: boolean; likeCount?: number }> {
  return request<{ liked: boolean; likeCount?: number }>(`/reviews/${reviewId}/like`, {
    method: "POST",
    body: JSON.stringify({})
  });
}

export function unlikeBenchmark(reviewId: string): Promise<{ liked: boolean; likeCount?: number }> {
  return request<{ liked: boolean; likeCount?: number }>(`/reviews/${reviewId}/like`, {
    method: "DELETE"
  });
}

export function listReviewComments(reviewId: string): Promise<ReviewComment[]> {
  return request<ReviewComment[]>(`/reviews/${reviewId}/comments`, { cache: "no-store" });
}

export function addReviewComment(reviewId: string, body: string): Promise<ReviewComment> {
  return request<ReviewComment>(`/reviews/${reviewId}/comments`, {
    method: "POST",
    body: JSON.stringify({ body })
  });
}

export function getProfile(userID: string, options?: { slim?: boolean }): Promise<UserProfile> {
  const suffix = options?.slim ? "?slim=1" : "";
  return request<UserProfile>(`/users/${userID}/profile${suffix}`, { cache: "no-store" });
}

export function completeOnboarding(userID: string): Promise<{ onboardingComplete: boolean }> {
  return request<{ onboardingComplete: boolean }>(`/users/${userID}/onboarding`, {
    method: "POST"
  });
}

export function updateProfile(
  userID: string,
  payload: Partial<Pick<UserProfile, "displayName" | "username" | "bio" | "isPublic" | "avatarPhotoURL" | "avatarPhotoBase64">>
): Promise<UserProfile> {
  return request<UserProfile>(`/users/${userID}/profile`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export function listActivity(
  userID: string,
  options?: { feed?: boolean; limit?: number; before?: string }
): Promise<ActivityItem[]> {
  const params = new URLSearchParams();
  if (options?.feed) params.set("feed", "true");
  if (options?.limit != null) params.set("limit", String(options.limit));
  if (options?.before) params.set("before", options.before);
  const qs = params.toString();
  return request<ActivityItem[]>(`/users/${userID}/activity${qs ? `?${qs}` : ""}`, {
    cache: "no-store"
  });
}

export function listWishlist(userID: string): Promise<string[]> {
  return request<string[]>(`/users/${userID}/wishlist`, { cache: "no-store" });
}

export function addWishlistItem(userID: string, benchID: string): Promise<void> {
  return request<void>(`/users/${userID}/wishlist`, {
    method: "POST",
    body: JSON.stringify({ benchId: benchID })
  });
}

export function removeWishlistItem(userID: string, benchID: string): Promise<void> {
  return request<void>(`/users/${userID}/wishlist/${benchID}`, {
    method: "DELETE"
  });
}

export function listFollowers(userID: string): Promise<string[]> {
  return request<string[]>(`/users/${userID}/followers`, { cache: "no-store" });
}

export function listFollowing(userID: string): Promise<string[]> {
  return request<string[]>(`/users/${userID}/following`, { cache: "no-store" });
}

export function listFriends(userID: string): Promise<UserSummary[]> {
  return request<UserSummary[]>(`/users/${userID}/friends`, { cache: "no-store" });
}

export function searchUsers(query: string, limit = 20): Promise<UserSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return Promise.resolve([]);
  const params = new URLSearchParams({ q, limit: String(limit) });
  return request<UserSearchResult[]>(`/users/search?${params.toString()}`, { cache: "no-store" });
}

export function followUser(_followerId: string, targetId: string): Promise<{ state: FollowRelationshipState }> {
  return request<{ state: FollowRelationshipState }>(`/users/${targetId}/follow`, {
    method: "POST",
    body: JSON.stringify({})
  });
}

export function unfollowUser(_followerId: string, targetId: string): Promise<{ state: FollowRelationshipState }> {
  return request<{ state: FollowRelationshipState }>(`/users/${targetId}/unfollow`, {
    method: "POST",
    body: JSON.stringify({})
  });
}

export function listFollowRequests(userID: string): Promise<FollowRequests> {
  return request<FollowRequests>(`/users/${userID}/follow-requests`, { cache: "no-store" });
}

export function decideFollowRequest(
  userID: string,
  otherUserId: string,
  action: "approve" | "reject" | "cancel"
): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/users/${userID}/follow-requests`, {
    method: "POST",
    body: JSON.stringify({ otherUserId, action })
  });
}

export function readReady(): Promise<{ status: string }> {
  const base = getApiBaseUrl();
  const readyUrl = base && base !== "/api/v1" ? base.replace(/\/api\/v1$/, "") + "/ready" : "/api/ready";
  return fetch(readyUrl, { cache: "no-store" }).then((res) => {
    if (!res.ok) {
      throw new APIError(res.status, "Service is not ready.");
    }
    return res.json() as Promise<{ status: string }>;
  });
}

export function listChallenges(parkId?: string, includeInactive = false): Promise<Challenge[]> {
  const params = new URLSearchParams();
  if (parkId) params.set("parkId", parkId);
  if (includeInactive) params.set("includeInactive", "true");
  const suffix = params.toString();
  return request<Challenge[]>(`/challenges${suffix ? `?${suffix}` : ""}`);
}

export function joinChallenge(challengeID: string, userID: string): Promise<void> {
  return request<void>(`/challenges/${challengeID}/join`, {
    method: "POST",
    body: JSON.stringify({ userId: userID })
  });
}

export function recordChallengeProgress(challengeID: string, userID: string, benchmarksAdd = 1): Promise<void> {
  return request<void>(`/challenges/${challengeID}/progress`, {
    method: "POST",
    body: JSON.stringify({ userId: userID, benchmarksAdd })
  });
}

export function getParkLeaderboard(parkID: string): Promise<LeaderboardEntry[]> {
  return request<LeaderboardEntry[]>(`/leaderboards/${parkID}`);
}

export function getChallengeFriendsProgress(challengeID: string): Promise<FriendChallengeProgress[]> {
  return request<FriendChallengeProgress[]>(`/challenges/${challengeID}/friends-progress`);
}

export function createContentReport(payload: {
  reporterUserId: string;
  targetType: string;
  targetId: string;
  reason: string;
}): Promise<{ id: string }> {
  return request<{ id: string }>("/reports", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function getFeatureFlag(flagKey: string): Promise<{ flagKey: string; isEnabled: boolean }> {
  return request<{ flagKey: string; isEnabled: boolean }>(`/admin/feature-flags/${flagKey}`);
}

export function upsertFeatureFlag(flagKey: string, isEnabled: boolean): Promise<{ flagKey: string; isEnabled: boolean }> {
  return request<{ flagKey: string; isEnabled: boolean }>(`/admin/feature-flags/${flagKey}`, {
    method: "PUT",
    body: JSON.stringify({ isEnabled })
  });
}
