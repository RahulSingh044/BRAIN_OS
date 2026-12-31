
export const ATTENTION_CONFIG = {
  // User is considered engaged for 60 seconds after interaction.
  engagementTimeoutMs: 60_000,

  // Persist accumulated durations periodically.
  persistenceIntervalMs: 5_000,
} as const;
