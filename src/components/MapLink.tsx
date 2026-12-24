import { openUrl } from "@tauri-apps/plugin-opener";
import { Icon } from "./Icons";

/** Google Maps treats this as a search, so old or partial place names still land nearby. */
export const mapSearchUrl = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.trim())}`;

/**
 * A small pin after a place name that opens the place in the browser on Google Maps.
 * Nothing is sent anywhere until it is clicked, so the app stays offline otherwise.
 */
export function MapPin({ place, onError }: { place: string; onError?: (e: unknown) => void }) {
  if (!place.trim()) return null;
  return (
    <button
      type="button"
      className="map-pin"
      aria-label={`Show ${place} on a map`}
      title={`Show ${place} on a map (opens your browser)`}
      onClick={(e) => { e.stopPropagation(); openUrl(mapSearchUrl(place)).catch((err) => onError?.(err)); }}
    >
      <Icon name="pin" size="1.3em" />
    </button>
  );
}

/** Place text followed by its pin, for use inside a line of facts. */
export function Place({ text, className, onError }: { text: string; className?: string; onError?: (e: unknown) => void }) {
  if (!text) return null;
  return <span className={className}>{text}<MapPin place={text} onError={onError} /></span>;
}
