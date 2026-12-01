import { createServer, type ServerResponse } from "node:http";
import { json, type HttpResponse } from "@carnet/framework";

const host = process.env.HOST ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 3000);

const send = (response: ServerResponse, result: HttpResponse): void => {
  const headers: Record<string, string> = { ...result.headers };

  if (result.body.kind === "data") {
    headers["content-type"] = result.body.serializer.contentType;
  } else if (result.body.kind === "stream") {
    headers["content-type"] = result.body.contentType;
  }

  response.writeHead(result.status, headers);

  if (result.body.kind === "data") {
    response.end(result.body.serializer.serialize(result.body.data));
  } else if (result.body.kind === "stream") {
    result.body.stream.pipe(response);
  } else {
    response.end();
  }
};

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    send(response, json({ status: "ok" }));
    return;
  }

  send(response, json({ error: "Not found" }, 404));
});

server.listen(port, host, () => {
  console.log(`Carnet API listening on http://${host}:${port}`);
});
