"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Search } from "lucide-react";

export interface SelectedLocation {
  latitude: number;
  longitude: number;
  displayName: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  providerLocationId: string | null;
  provider: "Google_Geocoding" | "Google_Places" | "Nominatim" | null;
  locationSource?: "BROWSER_GPS" | "USER_ENTERED" | "USER_SELECTED_MAP_POINT" | "GOOGLE_PLACE" | "GOOGLE_GEOCODING" | "OTHER_SUPPORTED_SOURCE";
}

interface LocationPickerProps {
  latitude?: number | null;
  longitude?: number | null;
  onSelect: (location: SelectedLocation) => void;
  className?: string;
  allowCurrentLocation?: boolean;
}

declare global {
  interface Window {
    google?: typeof google;
  }
}

let googleMapsPromise: Promise<google.maps.MapsLibrary> | null = null;

function loadGoogleMaps(apiKey: string): Promise<google.maps.MapsLibrary> {
  if (!googleMapsPromise) {
    const loadedMaps = window.google?.maps;
    if (loadedMaps?.importLibrary) {
      googleMapsPromise = loadedMaps.importLibrary("maps");
      return googleMapsPromise;
    }

    googleMapsPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>("script[data-earthcentric-google-maps]");
      if (existing?.dataset.loaded === "true") {
        resolve();
        return;
      }

      const script = existing || document.createElement("script");
      script.addEventListener("load", () => {
        script.dataset.loaded = "true";
        resolve();
      }, { once: true });
      script.addEventListener("error", () => reject(new Error("Google Maps could not be loaded.")), { once: true });

      if (!existing) {
        script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&loading=async&v=weekly`;
        script.async = true;
        script.defer = true;
        script.dataset.earthcentricGoogleMaps = "true";
        document.head.appendChild(script);
      }
    }).then(async () => {
      const maps = window.google?.maps;
      if (!maps?.importLibrary) {
        throw new Error("Google Maps loaded without its Maps library. Check the Maps JavaScript API key and API access.");
      }
      return maps.importLibrary("maps");
    }).catch((error: unknown) => {
      googleMapsPromise = null;
      throw error;
    });
  }
  return googleMapsPromise;
}

export function LocationPicker({
  latitude,
  longitude,
  onSelect,
  className = "",
  allowCurrentLocation = false,
}: LocationPickerProps) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const onSelectRef = useRef(onSelect);
  const reverseTimer = useRef<number | null>(null);
  const reverseRequest = useRef(0);
  const initialLocation = useRef({ latitude, longitude });
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState<Array<{ placeId: string; text: string }>>([]);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!apiKey || !mapElement.current) return;

    let disposed = false;
    void loadGoogleMaps(apiKey).then((mapsLibrary) => {
      if (disposed || !mapElement.current || !window.google?.maps) return;
      const start = initialLocation.current.latitude != null && initialLocation.current.longitude != null
        ? { lat: initialLocation.current.latitude, lng: initialLocation.current.longitude }
        : { lat: 20.5937, lng: 78.9629 };
      const map = new mapsLibrary.Map(mapElement.current, {
        center: start,
        zoom: initialLocation.current.latitude != null && initialLocation.current.longitude != null ? 15 : 5,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        gestureHandling: "greedy",
      });
      mapRef.current = map;

      const reverseGeocodeCenter = () => {
        const center = map.getCenter();
        if (!center) return;
        if (reverseTimer.current) window.clearTimeout(reverseTimer.current);
        reverseTimer.current = window.setTimeout(async () => {
          const requestId = ++reverseRequest.current;
          const lat = Number(center.lat().toFixed(6));
          const lng = Number(center.lng().toFixed(6));
          try {
            const response = await fetch("/api/location/geocode", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ mode: "reverse", latitude: lat, longitude: lng }),
            });
            if (!response.ok) throw new Error("Google reverse geocoding failed.");
            const result = await response.json() as SelectedLocation;
            if (requestId === reverseRequest.current) {
              onSelectRef.current({ ...result, locationSource: "USER_SELECTED_MAP_POINT" });
            }
          } catch {
            if (requestId === reverseRequest.current) {
              onSelectRef.current({
                latitude: lat,
                longitude: lng,
                displayName: "",
                street: "",
                city: "",
                state: "",
                postalCode: "",
                country: "India",
                providerLocationId: null,
                provider: null,
                locationSource: "USER_SELECTED_MAP_POINT",
              });
            }
          }
        }, 700);
      };

      map.addListener("idle", reverseGeocodeCenter);
    }).catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : "Google Maps could not be loaded.");
    });

    return () => {
      disposed = true;
      if (reverseTimer.current) window.clearTimeout(reverseTimer.current);
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || latitude == null || longitude == null) return;
    mapRef.current.panTo({ lat: latitude, lng: longitude });
  }, [latitude, longitude]);

  const handleSearch = async (placeId?: string) => {
    setBusy(true);
    setError("");
    try {
      if (placeId) {
        const response = await fetch("/api/location/geocode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "place", placeId }),
        });
        const result = await response.json() as SelectedLocation | { error?: string };
        if (!response.ok || !("latitude" in result)) {
          setError("error" in result ? result.error || "No location found." : "No location found.");
          return;
        }
        mapRef.current?.panTo({ lat: result.latitude, lng: result.longitude });
        mapRef.current?.setZoom(16);
        onSelectRef.current({ ...result, locationSource: "GOOGLE_PLACE" });
        setSuggestions([]);
        return;
      }
      if (query.trim().length < 3) {
        setError("Enter at least 3 characters to search.");
        return;
      }
      const response = await fetch("/api/location/geocode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "places", query: query.trim() }),
      });
      const result = await response.json() as
        | { suggestions: Array<{ placeId: string; text: string }> }
        | { error?: string };
      if (!response.ok || !("suggestions" in result)) {
        setError("error" in result ? result.error || "Place search is unavailable." : "Place search is unavailable.");
        return;
      }
      setSuggestions(result.suggestions);
    } catch {
      setError("Place search is unavailable. You can continue with manual entry.");
    } finally {
      setBusy(false);
    }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError("Browser location is unavailable. Enter the address manually.");
      return;
    }
    setGpsBusy(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        mapRef.current?.panTo({ lat, lng });
        mapRef.current?.setZoom(16);
        onSelectRef.current({
          latitude: lat,
          longitude: lng,
          displayName: "",
          street: "",
          city: "",
          state: "",
          postalCode: "",
          country: "India",
          providerLocationId: null,
          provider: null,
          locationSource: "BROWSER_GPS",
        });
        setGpsBusy(false);
      },
      (positionError) => {
        const messages: Record<number, string> = {
          1: "Location permission was denied. Enter the address manually.",
          2: "Your location is unavailable. Enter the address manually.",
          3: "Location request timed out. Enter the address manually.",
        };
        setError(messages[positionError.code] || "Location could not be detected.");
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  };

  const apiKeyConfigured = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);

  return (
    <div className={`space-y-2 ${className}`}>
      {allowCurrentLocation && (
        <button
          type="button"
          onClick={useCurrentLocation}
          disabled={gpsBusy}
          className="w-full rounded-lg border border-[#C8D8C0] bg-white px-3 py-2 text-xs font-semibold text-[#2D5A40]"
        >
          {gpsBusy ? <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" /> : <MapPin className="mr-1 inline h-3.5 w-3.5" />}
          Use current location
        </button>
      )}
      <div className="flex gap-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void handleSearch();
            }
          }}
          placeholder="Search a place or address"
          className="min-w-0 flex-1 rounded-lg border border-[#C8D8C0] bg-white px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={() => void handleSearch()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1F3A2E] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          Search
        </button>
      </div>
      {suggestions.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-[#C8D8C0] bg-white">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.placeId}
              type="button"
              onClick={() => void handleSearch(suggestion.placeId)}
              className="block w-full border-b border-[#E5EEE2] px-3 py-2 text-left text-xs last:border-0 hover:bg-[#F5F9F5]"
            >
              {suggestion.text}
            </button>
          ))}
        </div>
      )}
      {error && <p className="text-xs text-amber-700">{error}</p>}
      <div className="relative overflow-hidden rounded-xl border border-[#C8D8C0]">
        <div ref={mapElement} className="h-64 w-full" aria-label="Select a location on the map" />
        {apiKeyConfigured && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-[500] -translate-x-1/2 -translate-y-full">
            <MapPin className="h-8 w-8 fill-[#2D5A40] text-white drop-shadow" />
          </div>
        )}
      </div>
      <p className="text-[10px] text-muted-foreground">
        {apiKeyConfigured
          ? "Map data © Google. Address lookup and route calculations use Google Maps Platform."
          : "Google Maps credentials are not configured. The address form remains available for manual entry."}
      </p>
    </div>
  );
}
