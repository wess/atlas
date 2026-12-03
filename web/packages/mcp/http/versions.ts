/** Streamable HTTP revisions this handler speaks, newest first. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

export type ProtocolVersion = (typeof PROTOCOL_VERSIONS)[number];

export const LATEST_PROTOCOL_VERSION: ProtocolVersion = PROTOCOL_VERSIONS[0];

export const isSupportedVersion = (value: unknown): value is ProtocolVersion =>
  typeof value === "string" && (PROTOCOL_VERSIONS as readonly string[]).includes(value);

/** Echo the client's version when we speak it; otherwise offer our newest and let the client decide. */
export const negotiateVersion = (requested: unknown): ProtocolVersion =>
  isSupportedVersion(requested) ? requested : LATEST_PROTOCOL_VERSION;
