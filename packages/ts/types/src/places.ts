// The location picker: geocoding suggestions and the coordinates behind a
// picked one.

import { z } from "zod";

// ── Location picker (geocoding) ────────────────────────────────────────────

export const PlaceProvider = z.enum(["google", "open-meteo"]);
export type PlaceProvider = z.infer<typeof PlaceProvider>;

/** One pickable geocoding suggestion. `lat`/`lon`/`timezone` are present when the
 *  provider returns them inline (Open-Meteo); providers that resolve coordinates
 *  on selection (Google Places) leave them unset until a details lookup. */
export const PlaceCandidate = z.object({
  /** Stable provider id — a Google placeId, or the GeoNames id as a string. */
  id: z.string(),
  /** Primary one-line label, e.g. "Mohali, Punjab, India". */
  label: z.string(),
  /** Optional secondary context line, e.g. "Punjab, India". */
  secondary: z.string().optional(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  timezone: z.string().optional(),
});
export type PlaceCandidate = z.infer<typeof PlaceCandidate>;

export const PlacesAutocompleteResponse = z.object({
  candidates: z.array(PlaceCandidate),
  provider: PlaceProvider,
});
export type PlacesAutocompleteResponse = z.infer<
  typeof PlacesAutocompleteResponse
>;

/** Resolved coordinates for a picked candidate (Google details lookup, or the
 *  inline coords echoed back). */
export const PlaceDetails = z.object({
  lat: z.number(),
  lon: z.number(),
  timezone: z.string().optional(),
  label: z.string().optional(),
});
export type PlaceDetails = z.infer<typeof PlaceDetails>;
