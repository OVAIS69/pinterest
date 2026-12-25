export type ErrorCode =
  | "EMPTY_INPUT"
  | "INVALID_URL"
  | "UNSUPPORTED_HOST"
  | "NOT_A_PIN"
  | "NOT_FOUND"
  | "PRIVATE_OR_RESTRICTED"
  | "NO_MEDIA"
  | "UPSTREAM_BLOCKED"
  | "UPSTREAM_ERROR"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "BAD_MEDIA"
  | "TOO_LARGE";

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export const E = {
  empty: () => new AppError("EMPTY_INPUT", "Paste a Pinterest link first.", 400),
  invalid: () =>
    new AppError(
      "INVALID_URL",
      "That doesn't look like a valid link. Paste a Pinterest pin URL or a pin.it short link.",
      400,
    ),
  host: () =>
    new AppError(
      "UNSUPPORTED_HOST",
      "Only Pinterest links (pinterest.com or pin.it) are supported.",
      400,
    ),
  notPin: () =>
    new AppError(
      "NOT_A_PIN",
      "This link doesn't point to a single pin. Open the pin and copy its link (boards and profiles aren't supported).",
      400,
    ),
  notFound: () =>
    new AppError("NOT_FOUND", "This pin doesn't exist or has been deleted.", 404),
  restricted: () =>
    new AppError(
      "PRIVATE_OR_RESTRICTED",
      "This pin is private or requires a login, so it can't be downloaded.",
      403,
    ),
  noMedia: () =>
    new AppError(
      "NO_MEDIA",
      "Couldn't find a downloadable image or video on this pin.",
      422,
    ),
  blocked: () =>
    new AppError(
      "UPSTREAM_BLOCKED",
      "Pinterest refused the request from this server (rate limit or bot protection). Try again in a few minutes.",
      502,
    ),
  upstream: (detail = "") =>
    new AppError(
      "UPSTREAM_ERROR",
      `Couldn't reach Pinterest.${detail ? " " + detail : ""} Please try again.`,
      502,
    ),
  timeout: () =>
    new AppError("TIMEOUT", "Pinterest took too long to respond. Please try again.", 504),
  rate: () =>
    new AppError("RATE_LIMITED", "Too many requests. Please wait a moment and try again.", 429),
  badMedia: () =>
    new AppError(
      "BAD_MEDIA",
      "The file returned by Pinterest isn't a valid image or video.",
      502,
    ),
  tooLarge: () => new AppError("TOO_LARGE", "That file is too large to download here.", 413),
};
