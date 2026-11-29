export type ErrorDetail = Readonly<{
  path: string;
  code: string;
  message: string;
}>;

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: readonly ErrorDetail[];
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: readonly ErrorDetail[] = [],
    headers: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export const errorBody = (
  code: string,
  message: string,
  details: readonly ErrorDetail[] = [],
) => ({ error: { code, message, details } });
