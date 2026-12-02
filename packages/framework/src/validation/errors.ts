import { HttpError } from "../http/errors.ts";
import type { Issue } from "./core.ts";

export class ValidationError extends HttpError {
  constructor(issues: readonly Issue[]) {
    super(422, "VALIDATION_FAILED", "Données invalides", issues);
    this.name = "ValidationError";
  }
}