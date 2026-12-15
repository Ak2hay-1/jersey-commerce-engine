export interface RealtimeEvent {
  action: string;
  entity: string;
  entityId: string;
  at: string;
  /** Optional payload for targeted events (e.g. remote POS scans). */
  data?: Record<string, unknown>;
}
