import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";

function getBodyIdentifier(request: FastifyRequest) {
  const body = request.body;

  if (!body || typeof body !== "object") {
    return "unknown";
  }

  const record = body as {
    email?: unknown;
    identifier?: unknown;
    username?: unknown;
  };
  const identifier = record.identifier ?? record.email ?? record.username;

  return typeof identifier === "string"
    ? identifier.trim().toLowerCase()
    : "unknown";
}

function getSessionUserId(request: FastifyRequest) {
  return request.session?.get("userId") ?? null;
}

function getSessionOrIpKey(request: FastifyRequest, scope: string) {
  return `${scope}:${getSessionUserId(request) ?? request.ip}`;
}

export function registerRateLimit(app: FastifyInstance) {
  app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: "1 minute",
    keyGenerator: (request) => request.ip,
    errorResponseBuilder: (request, context) => {
      if (
        request.url.startsWith("/shortcuts/v1/") ||
        request.url.startsWith("/account/shortcuts-token")
      ) {
        return {
          success: false,
          message: `Rate limit exceeded. Retry in ${context.after}.`,
          error: { code: "RATE_LIMITED", retryAfter: context.after },
        };
      }

      return {
        statusCode: context.statusCode,
        error: "Too many requests",
        message: `Rate limit exceeded\nRetry in ${context.after}`,
        retryAfter: context.after,
      };
    },
  });
}

export const authLoginRateLimit = {
  hook: "preHandler" as const,
  max: 20,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-login:${request.ip}:${getBodyIdentifier(request)}`,
};

export const authRegisterRateLimit = {
  hook: "preHandler" as const,
  max: 20,
  timeWindow: "1 hour",
  keyGenerator: (request: FastifyRequest) =>
    `auth-register:${request.ip}`,
};

export const authUsernameAvailabilityRateLimit = {
  hook: "preHandler" as const,
  max: 60,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-username-availability:${request.ip}`,
};

export const authRegistrationVerifyRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-register-verify:${request.ip}:${getBodyIdentifier(request)}`,
};

export const authPasswordResetRequestRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-password-reset-request:${request.ip}:${getBodyIdentifier(request)}`,
};

export const authPasswordResetVerifyRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-password-reset-verify:${request.ip}:${getBodyIdentifier(request)}`,
};

export const authPasswordResetRecoveryCodeRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-password-reset-recovery-code:${request.ip}`,
};

export const authPasswordResetCompleteRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-password-reset-complete:${request.ip}`,
};

export const authLogoutRateLimit = {
  hook: "preHandler" as const,
  max: 30,
  timeWindow: "1 minute",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "auth-logout"),
};

export const accountDeletionRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-deletion"),
};

export const accountWriteRateLimit = {
  hook: "preHandler" as const,
  max: 30,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-write"),
};

export const accountLinkRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-link"),
};

export const accountEmailLinkVerifyRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-email-link-verify"),
};

export const accountEmailUnlinkRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-email-unlink"),
};

export const accountEmailUnlinkVerifyRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-email-unlink-verify"),
};

export const passwordChangeRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "password-change"),
};

export const accountRecoveryCodeRateLimit = {
  hook: "preHandler" as const,
  max: 5,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "account-recovery-code"),
};

export const authGoogleRateLimit = {
  hook: "preHandler" as const,
  max: 30,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) => `auth-google:${request.ip}`,
};

export const authGoogleActionRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    `auth-google-action:${request.ip}`,
};

export const financialReadRateLimit = {
  hook: "preHandler" as const,
  max: 180,
  timeWindow: "1 minute",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "financial-read"),
};

export const financialWriteRateLimit = {
  hook: "preHandler" as const,
  max: 60,
  timeWindow: "1 minute",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "financial-write"),
};

export const feedbackSubmitRateLimit = {
  hook: "preHandler" as const,
  max: 10,
  timeWindow: "15 minutes",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "feedback-submit"),
};

export const adminRateLimit = {
  max: 120,
  timeWindow: "1 minute",
  keyGenerator: (request: FastifyRequest) =>
    getSessionOrIpKey(request, "admin"),
};
