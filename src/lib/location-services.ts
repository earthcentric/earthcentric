import "server-only";

export interface LocationResult {
  latitude: number;
  longitude: number;
  displayName: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  providerLocationId: string | null;
  provider: "Google_Geocoding" | "Google_Places" | "Nominatim";
}

export interface RoadRoute {
  distanceKm: number;
  durationMinutes: number;
  provider: "Google_Routes" | "OSRM";
}

interface NominatimResult {
  place_id: number | string;
  lat: string;
  lon: string;
  display_name: string;
  address?: Record<string, string>;
}

export interface GooglePlacePrediction {
  placeId: string;
  text: string;
}

export async function searchGooglePlaces(query: string): Promise<GooglePlacePrediction[]> {
  const normalizedQuery = query.trim();
  if (normalizedQuery.length < 3 || normalizedQuery.length > 200) {
    throw new Error("Enter at least 3 characters to search for a place.");
  }
  const key = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) throw new Error("Google Maps server credentials are not configured.");
  const response = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
    },
    body: JSON.stringify({
      input: normalizedQuery,
      regionCode: "IN",
      languageCode: "en",
      includeRegionCodes: ["IN"],
    }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Google Places returned HTTP ${response.status}.`);
  const payload = await response.json() as {
    suggestions?: Array<{
      placePrediction?: { place?: string; placeId?: string; text?: { text?: string } };
    }>;
  };
  return (payload.suggestions || [])
    .map((suggestion) => {
      const prediction = suggestion.placePrediction;
      const placeId = prediction?.placeId || prediction?.place?.replace(/^places\//, "");
      const text = prediction?.text?.text;
      return placeId && text ? { placeId, text } : null;
    })
    .filter((entry): entry is GooglePlacePrediction => entry !== null)
    .slice(0, 8);
}

export async function getGooglePlace(placeId: string): Promise<LocationResult | null> {
  if (!/^[-A-Za-z0-9_]+$/.test(placeId)) throw new Error("The selected place is invalid.");
  const key = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) throw new Error("Google Maps server credentials are not configured.");
  const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=en&regionCode=IN`, {
    headers: {
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "id,formattedAddress,location,addressComponents",
    },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Google Place details returned HTTP ${response.status}.`);
  const payload = await response.json() as {
    id?: string;
    formattedAddress?: string;
    location?: { latitude?: number; longitude?: number };
    addressComponents?: Array<{ longText?: string; shortText?: string; types?: string[] }>;
  };
  const latitude = payload.location?.latitude;
  const longitude = payload.location?.longitude;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const components = payload.addressComponents || [];
  const component = (types: string[]) => components.find((entry) =>
    entry.types?.some((type) => types.includes(type))
  )?.longText || "";
  return {
    latitude: Number(latitude),
    longitude: Number(longitude),
    displayName: payload.formattedAddress || "",
    street: [
      component(["street_number"]),
      component(["route"]),
    ].filter(Boolean).join(" "),
    city: component(["locality", "administrative_area_level_2"]),
    state: component(["administrative_area_level_1"]),
    postalCode: component(["postal_code"]),
    country: component(["country"]) || "India",
    providerLocationId: payload.id || placeId,
    provider: "Google_Places",
  };
}

const locationCache = new Map<string, { expiresAt: number; value: LocationResult }>();
const routeCache = new Map<string, { expiresAt: number; value: RoadRoute }>();
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const globalLocationState = globalThis as typeof globalThis & {
  earthcentricNominatimNextRequestAt?: number;
};

function parseLocation(result: NominatimResult): LocationResult | null {
  const latitude = Number(result.lat);
  const longitude = Number(result.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const address = result.address || {};
  return {
    latitude,
    longitude,
    displayName: result.display_name,
    street: [
      address.house_number,
      address.road || address.pedestrian || address.footway,
    ].filter(Boolean).join(" "),
    city: address.city || address.town || address.village || address.suburb || "",
    state: address.state || "",
    postalCode: address.postcode || "",
    country: address.country || "India",
    providerLocationId: String(result.place_id),
    provider: "Nominatim",
  };
}

async function waitForNominatimSlot(): Promise<void> {
  const now = Date.now();
  const nextAt = globalLocationState.earthcentricNominatimNextRequestAt || now;
  const waitMs = Math.max(0, nextAt - now);
  globalLocationState.earthcentricNominatimNextRequestAt =
    Math.max(now, nextAt) + NOMINATIM_MIN_INTERVAL_MS;
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

async function fetchNominatim(url: URL): Promise<NominatimResult[]> {
  await waitForNominatimSlot();
  const baseUrl = process.env.NOMINATIM_BASE_URL || "https://nominatim.openstreetmap.org";
  const endpoint = new URL(url.pathname + url.search, baseUrl);
  const response = await fetch(endpoint, {
    headers: {
      "User-Agent": `EarthCentric/1.0 (${process.env.NOMINATIM_CONTACT_URL || "https://earthcentric.in"})`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Geocoding provider returned HTTP ${response.status}.`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error("Geocoding provider returned an invalid response.");
  return payload as NominatimResult[];
}

export async function geocodeAddress(query: string): Promise<LocationResult | null> {
  const normalizedQuery = query.trim().replace(/\s+/g, " ");
  if (normalizedQuery.length < 5 || normalizedQuery.length > 200) {
    throw new Error("Enter an address between 5 and 200 characters.");
  }

  const cacheKey = `search:${normalizedQuery.toLowerCase()}`;
  const cached = locationCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const googleKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (googleKey) {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", `${normalizedQuery}, India`);
    url.searchParams.set("key", googleKey);
    url.searchParams.set("region", "in");
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!response.ok) throw new Error(`Google Geocoding returned HTTP ${response.status}.`);
    const payload = await response.json() as {
      status?: string;
      results?: Array<{
        place_id?: string;
        formatted_address?: string;
        geometry?: { location?: { lat?: number; lng?: number } };
        address_components?: Array<{ long_name?: string; types?: string[] }>;
      }>;
    };
    const result = payload.results?.[0];
    const lat = result?.geometry?.location?.lat;
    const lng = result?.geometry?.location?.lng;
    if (payload.status === "OK" && result && Number.isFinite(lat) && Number.isFinite(lng)) {
      const components = result.address_components || [];
      const component = (types: string[]) => components.find((entry) =>
        entry.types?.some((type) => types.includes(type))
      )?.long_name || "";
      const location: LocationResult = {
        latitude: Number(lat),
        longitude: Number(lng),
        displayName: result.formatted_address || normalizedQuery,
        street: [
          component(["street_number"]),
          component(["route"]),
        ].filter(Boolean).join(" "),
        city: component(["locality", "administrative_area_level_2"]),
        state: component(["administrative_area_level_1"]),
        postalCode: component(["postal_code"]),
        country: component(["country"]) || "India",
        providerLocationId: result.place_id || null,
        provider: "Google_Geocoding",
      };
      locationCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, value: location });
      return location;
    }
  }

  const url = new URL("/search", "https://nominatim.openstreetmap.org");
  url.searchParams.set("q", normalizedQuery);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "in");
  const result = (await fetchNominatim(url))[0];
  if (!result) return null;
  const location = parseLocation(result);
  if (location) locationCache.set(cacheKey, { expiresAt: Date.now() + CACHE_DURATION_MS, value: location });
  return location;
}

export async function reverseGeocode(latitude: number, longitude: number): Promise<LocationResult | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error("The selected map coordinates are invalid.");
  }

  const cacheKey = `reverse:${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  const cached = locationCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const googleKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (googleKey) {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("latlng", `${latitude},${longitude}`);
    url.searchParams.set("key", googleKey);
    url.searchParams.set("region", "in");
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!response.ok) throw new Error(`Google Geocoding returned HTTP ${response.status}.`);
    const payload = await response.json() as {
      status?: string;
      results?: Array<{
        place_id?: string;
        formatted_address?: string;
        address_components?: Array<{ long_name?: string; types?: string[] }>;
      }>;
    };
    const result = payload.results?.[0];
    if (payload.status === "OK" && result) {
      const components = result.address_components || [];
      const component = (types: string[]) => components.find((entry) =>
        entry.types?.some((type) => types.includes(type))
      )?.long_name || "";
      const location: LocationResult = {
        latitude,
        longitude,
        displayName: result.formatted_address || "",
        street: [
          component(["street_number"]),
          component(["route"]),
        ].filter(Boolean).join(" "),
        city: component(["locality", "administrative_area_level_2"]),
        state: component(["administrative_area_level_1"]),
        postalCode: component(["postal_code"]),
        country: component(["country"]) || "India",
        providerLocationId: result.place_id || null,
        provider: "Google_Geocoding",
      };
      locationCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, value: location });
      return location;
    }
  }

  const url = new URL("/reverse", "https://nominatim.openstreetmap.org");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  const result = (await fetchNominatim(url))[0];
  if (!result) return null;
  const location = parseLocation(result);
  if (location) locationCache.set(cacheKey, { expiresAt: Date.now() + CACHE_DURATION_MS, value: location });
  return location;
}

export async function getRoadRoute(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number }
): Promise<RoadRoute | null> {
  const coordinates = [from, to];
  if (coordinates.some(({ latitude, longitude }) =>
    !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
  )) {
    throw new Error("Route coordinates are invalid.");
  }

  const cacheKey = `route:${from.latitude.toFixed(5)},${from.longitude.toFixed(5)}:${to.latitude.toFixed(5)},${to.longitude.toFixed(5)}`;
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const googleKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  if (!googleKey) {
    throw new Error("Google Maps Routes is not configured. Shipping quotes require a configured server-side Google Maps key.");
  }
  if (googleKey) {
    const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": googleKey,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: from.latitude, longitude: from.longitude } } },
        destination: { location: { latLng: { latitude: to.latitude, longitude: to.longitude } } },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        units: "METRIC",
      }),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Google Routes returned HTTP ${response.status}.`);
    const payload = await response.json() as {
      routes?: Array<{ distanceMeters?: number; duration?: string }>;
    };
    const route = payload.routes?.[0];
    if (route && Number.isFinite(route.distanceMeters)) {
      const durationSeconds = route.duration?.endsWith("s")
        ? Number(route.duration.slice(0, -1))
        : 0;
      const result: RoadRoute = {
        distanceKm: Number(route.distanceMeters) / 1000,
        durationMinutes: Number.isFinite(durationSeconds) ? durationSeconds / 60 : 0,
        provider: "Google_Routes",
      };
      routeCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, value: result });
      return result;
    }
    return null;
  }

  return null;
}
