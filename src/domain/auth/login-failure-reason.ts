export const LOGIN_FAILURE_REASONS = [
  'UNKNOWN_EMAIL',
  'USER_INACTIVE',
  'INVALID_CREDENTIALS',
] as const;

export type LoginFailureReason = (typeof LOGIN_FAILURE_REASONS)[number];
