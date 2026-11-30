/** Browser geolocation helpers for actions that require being at a bench. */

export function readCurrentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject(new Error("location isn't available on this device"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 12_000,
      maximumAge: 15_000
    });
  });
}

/** A short, lowercase message for a failed location read. */
export function describeLocationError(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  // GeolocationPositionError codes: 1 permission denied, 2 unavailable, 3 timeout.
  if (code === 1) {
    return "location is turned off for benchmark. allow location in your browser settings, then try again";
  }
  if (code === 2) return "we couldn't find your location. step outside or move a little, then try again";
  if (code === 3) return "finding your location took too long. try again";
  return err instanceof Error && err.message ? err.message : "we couldn't get your location. try again";
}
