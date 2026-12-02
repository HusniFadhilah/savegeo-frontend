/**
 * One source for the notice that a place name leaves the platform (finding R-6).
 *
 * A place name typed in a search box, or mentioned to the assistant when it asks to find or
 * select an area, is sent through the SaveGeo backend to Nominatim (OpenStreetMap). The same
 * wording is shown at every surface that can trigger that lookup, so the user is told before
 * the name is sent, not after.
 */
export const EXTERNAL_SEARCH_PROVIDER = "Nominatim (OpenStreetMap)";

export const SEARCH_BOX_DISCLOSURE = {
  id: "Nama tempat yang Anda ketik dikirim ke Nominatim (OpenStreetMap) untuk pencarian. Titik hasil pencarian dipakai untuk menampilkan lokasi di peta.",
  en: "The place name you enter is sent to Nominatim (OpenStreetMap) for search. The returned point is used to show the location on the map.",
} as const;

export const CHAT_DISCLOSURE = {
  id: "Nama tempat yang Anda sebut ke asisten dikirim ke Nominatim (OpenStreetMap) bila asisten diminta mencari atau memilih wilayah.",
  en: "A place name you give the assistant is sent to Nominatim (OpenStreetMap) when it is asked to find or select an area.",
} as const;

export const ACTION_DISCLOSURE = {
  id: "nama tempat dikirim ke Nominatim (OpenStreetMap)",
  en: "the place name is sent to Nominatim (OpenStreetMap)",
} as const;

/** Assistant actions whose execution looks a place name up externally. */
export const PLACE_LOOKUP_ACTIONS: ReadonlySet<string> = new Set([
  "select_aoi",
  "fly_to",
  "set_aoi_geocode",
  "download_boundary_geojson",
]);
