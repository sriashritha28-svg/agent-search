export const ERROR_CODES = new Set(["unsupported", "blocked", "not_found", "internal"]);

export class PageError extends Error {
  constructor(status, message, code = errorCodeForStatus(status)) {
    super(message);
    this.name = "PageError";
    this.status = status;
    this.code = ERROR_CODES.has(code) ? code : errorCodeForStatus(status);
  }
}

export function errorCodeForStatus(status) {
  if (status === 404) return "not_found";
  if (status === 401 || status === 403) return "blocked";
  if (status === 400 || status === 413 || status === 415) return "unsupported";
  return "internal";
}
