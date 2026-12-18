// Shared types for the cross-Agent Artifacts hub (#184). Hermes has no artifacts endpoint, so the
// collection is derived from the latest sessions + their assistant transcripts (see api.ts).
import type { GatewayFileRef } from '../../hermes/artifacts/refs';

export type ArtifactKind = 'code' | 'data' | 'link' | 'image' | 'file';

/** MEDIA ref before it is tied to the session/profile it came from. */
export type ArtifactFileRef = Omit<GatewayFileRef, 'sessionId' | 'profile'>;

export interface ArtifactItem {
  id: string;
  kind: ArtifactKind;
  /** Display name (file name, link text / host+path, or code language + first line). */
  title: string;
  profile: string;
  sessionId: string;
  sessionTitle: string;
  /** True for artifacts from the Agent's canonical main chat (jump-to-chat omits `sessionId`). */
  isMain?: boolean;
  /** Milliseconds: source message timestamp, else the session's last activity. */
  at: number;
  /** Present for `MEDIA:` files/images/data (already tied to profile + sessionId). */
  ref?: GatewayFileRef;
  /** Present for Markdown images, Markdown links and bare http(s) URLs. */
  url?: string;
  /** Present for fenced code / data blocks. */
  code?: string;
  /** Fence language (normalized lowercase) for code/data blocks. */
  lang?: string;
}

/** One extracted artifact from a single message, before session metadata / ids are attached. */
export interface ExtractedArtifact {
  kind: ArtifactKind;
  title: string;
  ref?: ArtifactFileRef;
  url?: string;
  code?: string;
  lang?: string;
}

export interface ArtifactGroup {
  kind: ArtifactKind;
  label: string;
  items: ArtifactItem[];
}

export interface ArtifactCollection {
  items: ArtifactItem[];
  /** True when the session or transcript-page caps cut off older data. */
  truncated: boolean;
  /** Session ids whose transcript could not be loaded (the rest of the collection still returned). */
  failedSessions: string[];
}
