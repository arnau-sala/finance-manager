import type { FastifyInstance } from "fastify";

import { getProductionAllowedOrigins } from "../config/deployment.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DEVELOPMENT_ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:4173",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:4173",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
];

function normalizeOrigin(origin: string) {
  try {
    return new URL(origin).origin;
  } catch {
    return null;
  }
}

function getConfiguredAllowedOrigins() {
  return (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin)
    .filter((origin): origin is string => Boolean(origin));
}

function isDevelopmentTunnelOrigin(origin: string) {
  if (process.env.NODE_ENV === "production") {
    return false;
  }

  try {
    const { hostname, protocol } = new URL(origin);

    return protocol === "https:" && hostname.endsWith(".devtunnels.ms");
  } catch {
    return false;
  }
}

function getAllowedOrigins() {
  const configuredAllowedOrigins = getConfiguredAllowedOrigins();

  if (configuredAllowedOrigins.length > 0) {
    return configuredAllowedOrigins;
  }

  if (process.env.NODE_ENV === "production") {
    return getProductionAllowedOrigins();
  }

  return DEVELOPMENT_ALLOWED_ORIGINS;
}

export function registerOriginCheck(app: FastifyInstance) {
  const allowedOrigins = new Set(getAllowedOrigins());
  const usesShortcutResponse = (url: string) =>
    url.startsWith("/shortcuts/v1/") ||
    url.startsWith("/account/shortcuts-token");

  app.addHook("preHandler", async (request, reply) => {
    if (!MUTATING_METHODS.has(request.method)) {
      return;
    }

    if (request.headers["sec-fetch-site"] === "cross-site") {
      if (usesShortcutResponse(request.url)) {
        return reply.code(403).send({
          success: false,
          message: "Origin not allowed",
          error: { code: "ORIGIN_NOT_ALLOWED" },
        });
      }

      return reply.code(403).send({ error: "Origin not allowed" });
    }

    const originHeader = request.headers.origin;

    if (originHeader === undefined) {
      return;
    }

    const origin =
      typeof originHeader === "string" ? normalizeOrigin(originHeader) : null;

    if (
      !origin ||
      (!allowedOrigins.has(origin) && !isDevelopmentTunnelOrigin(origin))
    ) {
      if (usesShortcutResponse(request.url)) {
        return reply.code(403).send({
          success: false,
          message: "Origin not allowed",
          error: { code: "ORIGIN_NOT_ALLOWED" },
        });
      }

      return reply.code(403).send({ error: "Origin not allowed" });
    }
  });
}
