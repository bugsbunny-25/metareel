import type { components } from '@/api/schema';

import { fromUTC } from './zones';

type WatchInput = components['schemas']['WatchInput'];
type WatchEntry = components['schemas']['WatchEntry'];

// Everything a stored watch says that a new one can be sent with (the web's undo.js has the same list).
const SENT = [
  'client_key', 'tmdb_kind', 'tmdb_id', 'season_number', 'episode_number', 'tz', 'utc_offset_minutes', 'time_precision', 'rating', 'liked', 'notes',
  'venue_kind', 'tags', 'venue_id', 'screen_id', 'seat', 'screening_type', 'event_name', 'with_qa', 'price_minor', 'fees_minor', 'concessions_minor',
  'currency', 'tickets_count', 'booking_source', 'subscription_id', 'face_value_minor', 'provider_id', 'provider_name', 'monetization', 'media',
  'edition', 'device', 'dimension', 'resolution', 'hdr', 'audio_format', 'frame_rate', 'audio_language', 'subtitle_language',
  'content_aspect_variable', 'screen_width', 'screen_height', 'screen_dim_unit',
] as const satisfies readonly (keyof WatchInput & keyof WatchEntry)[];

/** The body that logs a deleted watch again, at its old place in the diary. */
export function relogInput(w: WatchEntry, key: string): WatchInput {
  const out: Record<string, unknown> = { client_key: key };
  for (const k of SENT) if (w[k] != null) out[k] = w[k];
  const at = (t?: string | null) => fromUTC(t)?.toISOString();
  out.ended_at = at(w.ended_at);
  if (w.started_at) out.started_at = at(w.started_at);
  if (w.content_aspect_ratio_text) out.content_aspect_ratio = w.content_aspect_ratio_text;
  if (w.screen_aspect_ratio) out.screen_aspect_ratio = String(w.screen_aspect_ratio);
  out.formats = (w.formats ?? []).map((f) => f.slug);
  out.restore_id = w.id;
  return out as WatchInput;
}
