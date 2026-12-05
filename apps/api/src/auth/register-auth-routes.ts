import {
  DOCUMENT_UPLOAD_BODY_LIMIT,
  ORDER_ATTACHMENT_UPLOAD_BODY_LIMIT,
  ORDER_COMMAND_BODY_LIMIT,
} from "@freight/auth/contracts";
import {
  PROXY_IP_HEADER,
  PROXY_SECRET_HEADER,
  trustedProxyIp,
} from "@freight/auth/proxy-ip";
import { MAX_PROFILE_PHOTO_BYTES } from "@freight/auth/runtime";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthService } from "./auth.module.js";

export function registerAuthRoutes(
  fastify: FastifyInstance,
  service: AuthService,
  origin: string,
  proxySecret?: string,
): void {
  async function forward(request: FastifyRequest, reply: FastifyReply) {
    const target = new URL(request.url, origin);
    const headers = new Headers();
    for (const name of [
      "origin",
      "cookie",
      "content-type",
      "user-agent",
      "sec-fetch-site",
      "sec-fetch-mode",
      "sec-fetch-dest",
    ]) {
      const value = request.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    const encoding = request.headers["content-encoding"];
    if (encoding !== undefined && encoding !== "identity") {
      return reply.code(415).send({ code: "INVALID_REQUEST" });
    }
    // Direct mode ignores every client-supplied forwarding assertion.
    // Proxy mode requires an authenticated assertion, including on callbacks.
    let ip = request.ip;
    if (proxySecret !== undefined) {
      const assertion = new Headers();
      for (const name of [PROXY_IP_HEADER, PROXY_SECRET_HEADER]) {
        const value = request.headers[name];
        if (typeof value !== "string")
          return reply.code(403).send({ code: "AUTH_REQUEST_FAILED" });
        assertion.set(name, value);
      }
      const trusted = trustedProxyIp(assertion, proxySecret);
      if (!trusted)
        return reply.code(403).send({ code: "AUTH_REQUEST_FAILED" });
      ip = trusted;
    }
    headers.set("x-movaro-client-ip", ip);
    const body =
      request.body === undefined || request.method === "GET"
        ? undefined
        : Buffer.isBuffer(request.body)
          ? new Uint8Array(request.body)
          : JSON.stringify(request.body);
    const result = await service.handle(
      new Request(target, {
        method: request.method,
        headers,
        ...(body === undefined ? {} : { body }),
      }),
    );
    reply.code(result.status);
    for (const [name, value] of result.headers) {
      if (name !== "set-cookie") reply.header(name, value);
    }
    const cookies = result.headers.getSetCookie();
    if (cookies.length) reply.header("set-cookie", cookies);
    if (!result.body) return reply.send(null);
    return reply.send(Buffer.from(await result.arrayBuffer()));
  }

  fastify.route({
    method: ["GET", "POST"],
    url: "/api/v1/auth/*",
    bodyLimit: 16_384,
    handler: forward,
  });
  fastify.route({
    method: "POST",
    url: "/api/v1/auth/orders",
    bodyLimit: ORDER_COMMAND_BODY_LIMIT,
    handler: forward,
  });
  fastify.route({
    method: "POST",
    url: "/api/v1/auth/documents/upload",
    bodyLimit: DOCUMENT_UPLOAD_BODY_LIMIT,
    handler: forward,
  });
  fastify.route({
    method: "POST",
    url: "/api/v1/auth/orders/attachments/upload",
    bodyLimit: ORDER_ATTACHMENT_UPLOAD_BODY_LIMIT,
    handler: forward,
  });
  fastify.register((scope, _options, done) => {
    scope.addContentTypeParser(
      ["image/jpeg", "image/png"],
      { parseAs: "buffer", bodyLimit: MAX_PROFILE_PHOTO_BYTES },
      (_request, body, parsed) => parsed(null, body),
    );
    scope.route({
      method: ["GET", "POST", "DELETE"],
      url: "/api/v1/auth/profile/photo",
      bodyLimit: MAX_PROFILE_PHOTO_BYTES,
      handler: forward,
    });
    done();
  });
}
