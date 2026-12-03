import { jsonSerializer, respond } from "./serializers.ts";
import type { HttpResponse } from "./types.ts";

export { jsonSerializer } from "./serializers.ts";

export const json = (data: unknown, status = 200): HttpResponse =>
  respond(data, jsonSerializer, status);

export const created = (data: unknown, location: string): HttpResponse => ({
  ...json(data, 201),
  headers: {
    location,
  },
});

export const noContent = (): HttpResponse => ({
  status: 204,
  headers: {},
  body: {
    kind: "empty",
  },
});
