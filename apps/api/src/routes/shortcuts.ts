import { createHash, randomBytes } from "node:crypto";

import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { Prisma } from "@prisma/client";
import * as Sentry from "@sentry/node";
import { z } from "zod";

import { getAuthenticatedUserId } from "../auth/authenticated-user.js";
import { getTodayDateOnly, parseDateOnly } from "../dates/date-only.js";
import { db } from "../db/client.js";
import { writeTransactionOptions } from "../db/transaction-options.js";
import {
  accountWriteRateLimit,
  financialReadRateLimit,
  financialWriteRateLimit,
} from "../security/rate-limit.js";
import { CurrencyLedgerError } from "../services/currency-ledger-service.js";
import { createTransactionRecord } from "../services/transaction-service.js";

const SHORTCUT_TOKEN_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
const IDEMPOTENCY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MAX_AMOUNT_CENTS = 2_147_483_647n;
const DECIMAL_AMOUNT_PATTERN = /^\d+(?:\.\d{1,2})?$/;

function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
) {
  return reply.code(statusCode).send({
    success: false,
    message,
    error: {
      code,
      ...(details === undefined ? {} : { details }),
    },
  });
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function getAllowedUserId() {
  return process.env.SHORTCUTS_ALLOWED_USER_ID?.trim() || null;
}

function isAllowedUser(userId: string) {
  return getAllowedUserId() === userId;
}

function getTokenFromRequest(authorization: string | undefined) {
  if (!authorization) {
    return null;
  }

  const match = /^Bearer (fm_shortcuts_[A-Za-z0-9_-]{43})$/.exec(authorization);
  return match?.[1] ?? null;
}

async function authenticateShortcutToken(authorization: string | undefined) {
  const token = getTokenFromRequest(authorization);
  if (!token || !getAllowedUserId()) {
    return null;
  }

  const accessToken = await db.shortcutsAccessToken.findUnique({
    where: { tokenHash: hash(token) },
    include: {
      user: {
        select: { id: true, username: true, status: true },
      },
    },
  });
  const now = new Date();

  if (
    !accessToken ||
    accessToken.expiresAt <= now ||
    accessToken.user.status !== "APPROVED" ||
    !isAllowedUser(accessToken.userId)
  ) {
    return null;
  }

  const usageUpdate = await db.shortcutsAccessToken.updateMany({
    where: { id: accessToken.id, expiresAt: { gt: now } },
    data: { lastUsedAt: now },
  });
  if (usageUpdate.count === 0) {
    return null;
  }

  return accessToken.user;
}

function decimalToCents(amount: string) {
  const [wholePart, decimalPart = ""] = amount.split(".");
  return BigInt(wholePart) * 100n + BigInt(decimalPart.padEnd(2, "0"));
}

function parseShortcutAmount(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }

  if (typeof value === "number" && !Number.isFinite(value)) {
    return null;
  }

  const raw = String(value).trim();
  if (!raw || raw.length > 64) {
    return null;
  }

  const hasEuro = /€|\bEUR\b/i.test(raw);
  const hasDollar = /\$|\bUSD\b/i.test(raw);

  if (hasEuro && hasDollar) {
    return null;
  }

  const detectedCurrency = hasEuro ? "EUR" : hasDollar ? "USD" : undefined;
  let numeric = raw
    .replace(/\b(?:EUR|USD)\b/gi, "")
    .replace(/[€$\s\u00a0\u202f]/g, "");

  if (/^[.,]\d{1,2}$/.test(numeric)) {
    numeric = `0${numeric}`;
  }

  if (!/^[\d.,]+$/.test(numeric)) {
    return null;
  }

  const lastDot = numeric.lastIndexOf(".");
  const lastComma = numeric.lastIndexOf(",");
  const decimalSeparator = lastDot > lastComma ? "." : lastComma >= 0 ? "," : null;
  let normalized = numeric;

  if (decimalSeparator && lastDot >= 0 && lastComma >= 0) {
    const decimalDigits = numeric.length - numeric.lastIndexOf(decimalSeparator) - 1;
    if (decimalDigits < 1 || decimalDigits > 2) {
      return null;
    }

    const groupingSeparator = decimalSeparator === "." ? "," : ".";
    normalized = numeric.split(groupingSeparator).join("");
    if (decimalSeparator === ",") {
      normalized = normalized.replace(",", ".");
    }
  } else if (decimalSeparator) {
    const occurrences = numeric.split(decimalSeparator).length - 1;
    const suffix = numeric.slice(numeric.lastIndexOf(decimalSeparator) + 1);
    const isGroupedInteger = /^\d{1,3}(?:[.,]\d{3})+$/.test(numeric);

    if (occurrences === 1 && suffix.length === 3 && isGroupedInteger) {
      normalized = numeric.split(decimalSeparator).join("");
    } else if (suffix.length >= 1 && suffix.length <= 2 && occurrences === 1) {
      normalized = numeric.replace(decimalSeparator, ".");
    } else {
      return null;
    }
  }

  if (!DECIMAL_AMOUNT_PATTERN.test(normalized)) {
    return null;
  }

  if (normalized.length > 11) {
    return null;
  }

  const amountCents = decimalToCents(normalized);
  if (amountCents <= 0n || amountCents > MAX_AMOUNT_CENTS) {
    return null;
  }

  return {
    amountMinor: Number(amountCents),
    detectedCurrency,
  };
}

const amountSchema = z.unknown().transform((value, context) => {
  const parsed = parseShortcutAmount(value);
  if (!parsed) {
    context.addIssue({
      code: "custom",
      message: "Use a positive amount with at most two decimal places",
    });
    return z.NEVER;
  }

  return parsed;
});

const expenseBodySchema = z
  .object({
    categoryId: z.string().trim().min(1),
    description: z.string().trim().min(1).max(50),
    amount: amountSchema,
    currency: z.enum(["EUR", "USD"]).optional(),
    date: z.iso.date().optional(),
  })
  .strict()
  .superRefine((expense, context) => {
    if (!expense.currency && !expense.amount.detectedCurrency) {
      context.addIssue({
        code: "custom",
        path: ["currency"],
        message: "Specify currency when amount does not include a € or $ symbol",
      });
    }

    if (
      expense.currency !== undefined &&
      expense.amount.detectedCurrency !== undefined &&
      expense.currency !== expense.amount.detectedCurrency
    ) {
      context.addIssue({
        code: "custom",
        path: ["currency"],
        message: "Currency does not match the currency symbol in amount",
      });
    }
  })
  .transform((expense) => ({
    ...expense,
    amount: expense.amount.amountMinor,
    currency: (expense.currency ?? expense.amount.detectedCurrency ?? "EUR") as
      | "EUR"
      | "USD",
  }));

const idempotencyKeySchema = z.string().min(8).max(128).regex(
  /^[A-Za-z0-9._:-]+$/,
  "Idempotency-Key contains unsupported characters",
);

function createShortcutToken() {
  return `fm_shortcuts_${randomBytes(32).toString("base64url")}`;
}

function createRequestHash(input: {
  categoryId: string;
  description: string;
  amountMinor: number;
  currency: "EUR" | "USD";
  date: string | null;
}) {
  return hash(JSON.stringify(input));
}

function isUniqueConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export const shortcutsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("Cache-Control", "private, no-store");
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    const statusCode =
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : null;

    if (statusCode !== null && statusCode >= 400 && statusCode < 500) {
      const code =
        statusCode === 413
          ? "PAYLOAD_TOO_LARGE"
          : statusCode === 415
            ? "UNSUPPORTED_MEDIA_TYPE"
            : "INVALID_REQUEST";
      const message =
        statusCode === 413
          ? "Request body is too large"
          : "The request could not be processed";

      return sendError(reply, statusCode, code, message);
    }

    request.log.error({ err: error }, "Shortcut API request failed");
    Sentry.captureException(error);
    return sendError(reply, 500, "INTERNAL_ERROR", "The request could not be completed");
  });

  app.get(
    "/account/shortcuts-token",
    { config: { rateLimit: accountWriteRateLimit } },
    async (request, reply) => {
      const userId = await getAuthenticatedUserId(request);
      if (!userId) {
        return sendError(reply, 401, "UNAUTHENTICATED", "Sign in to manage this token");
      }

      if (!isAllowedUser(userId)) {
        return sendError(reply, 404, "NOT_AVAILABLE", "Shortcut access is not available for this account");
      }

      const token = await db.shortcutsAccessToken.findUnique({
        where: { userId },
        select: { createdAt: true, expiresAt: true, lastUsedAt: true },
      });

      return reply.send({
        success: true,
        message: "Shortcut token status loaded",
        token: token && token.expiresAt > new Date()
          ? {
              active: true,
              createdAt: token.createdAt.toISOString(),
              expiresAt: token.expiresAt.toISOString(),
              lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
            }
          : { active: false, createdAt: null, expiresAt: null, lastUsedAt: null },
      });
    },
  );

  app.post(
    "/account/shortcuts-token",
    { config: { rateLimit: accountWriteRateLimit } },
    async (request, reply) => {
      const userId = await getAuthenticatedUserId(request);
      if (!userId) {
        return sendError(reply, 401, "UNAUTHENTICATED", "Sign in to manage this token");
      }

      if (!isAllowedUser(userId)) {
        return sendError(reply, 404, "NOT_AVAILABLE", "Shortcut access is not available for this account");
      }

      const token = createShortcutToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SHORTCUT_TOKEN_LIFETIME_MS);

      await db.shortcutsAccessToken.upsert({
        where: { userId },
        create: { userId, tokenHash: hash(token), createdAt: now, expiresAt },
        update: {
          tokenHash: hash(token),
          createdAt: now,
          expiresAt,
          lastUsedAt: null,
        },
      });

      return reply.code(201).send({
        success: true,
        message: "Shortcut token created. Copy it now; it will not be shown again.",
        token,
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  app.delete(
    "/account/shortcuts-token",
    { config: { rateLimit: accountWriteRateLimit } },
    async (request, reply) => {
      const userId = await getAuthenticatedUserId(request);
      if (!userId) {
        return sendError(reply, 401, "UNAUTHENTICATED", "Sign in to manage this token");
      }

      if (!isAllowedUser(userId)) {
        return sendError(reply, 404, "NOT_AVAILABLE", "Shortcut access is not available for this account");
      }

      await db.shortcutsAccessToken.deleteMany({ where: { userId } });
      return reply.send({ success: true, message: "Shortcut token revoked" });
    },
  );

  app.get(
    "/shortcuts/v1/categories",
    { config: { rateLimit: financialReadRateLimit } },
    async (request, reply) => {
      const user = await authenticateShortcutToken(request.headers.authorization);
      if (!user) {
        return sendError(reply, 401, "INVALID_TOKEN", "The Shortcut token is invalid, expired, or revoked");
      }

      const [categories, individualUsage, groupUsage] = await Promise.all([
        db.category.findMany({
          where: { type: "EXPENSE" },
          select: { id: true, name: true, type: true },
          orderBy: { name: "asc" },
        }),
        db.transaction.groupBy({
          by: ["categoryId"],
          where: { userId: user.id, type: "EXPENSE", groupId: null },
          _count: { _all: true },
        }),
        db.transactionGroup.groupBy({
          by: ["categoryId"],
          where: { userId: user.id },
          _count: { _all: true },
        }),
      ]);
      const usage = new Map<string, number>();

      for (const row of [...individualUsage, ...groupUsage]) {
        usage.set(row.categoryId, (usage.get(row.categoryId) ?? 0) + row._count._all);
      }

      const ranked = categories
        .map((category) => ({
          ...category,
          usageCount: usage.get(category.id) ?? 0,
        }))
        .sort((first, second) =>
          second.usageCount - first.usageCount || first.name.localeCompare(second.name),
        );

      return reply.send({
        success: true,
        message: "Expense categories loaded",
        categories: {
          favorites: ranked.slice(0, 6),
          otherCategories: ranked.slice(6),
        },
      });
    },
  );

  app.post(
    "/shortcuts/v1/expenses",
    { config: { rateLimit: financialWriteRateLimit } },
    async (request, reply) => {
      const user = await authenticateShortcutToken(request.headers.authorization);
      if (!user) {
        return sendError(reply, 401, "INVALID_TOKEN", "The Shortcut token is invalid, expired, or revoked");
      }

      const keyResult = idempotencyKeySchema.safeParse(request.headers["idempotency-key"]);
      if (!keyResult.success) {
        return sendError(reply, 400, "IDEMPOTENCY_KEY_REQUIRED", "Provide an Idempotency-Key between 8 and 128 characters");
      }

      const parsedBody = expenseBodySchema.safeParse(request.body);
      if (!parsedBody.success) {
        return sendError(
          reply,
          400,
          "VALIDATION_ERROR",
          "Expense details are invalid",
          parsedBody.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        );
      }

      const category = await db.category.findFirst({
        where: { id: parsedBody.data.categoryId, type: "EXPENSE" },
        select: { id: true },
      });
      if (!category) {
        return sendError(reply, 400, "CATEGORY_INVALID", "Choose an existing expense category");
      }

      const date = parsedBody.data.date ?? getTodayDateOnly();
      const occurredOn = parseDateOnly(date);
      const normalizedInput = {
        categoryId: category.id,
        description: parsedBody.data.description,
        amountMinor: parsedBody.data.amount,
        currency: parsedBody.data.currency,
        date: parsedBody.data.date ?? null,
      };
      const requestHash = createRequestHash(normalizedInput);
      const now = new Date();

      try {
        const result = await db.$transaction(async (client) => {
          await client.shortcutsIdempotencyKey.deleteMany({
            where: { userId: user.id, expiresAt: { lte: now } },
          });

          const existing = await client.shortcutsIdempotencyKey.findUnique({
            where: { userId_key: { userId: user.id, key: keyResult.data } },
          });

          if (existing) {
            if (existing.requestHash !== requestHash) {
              return { kind: "conflict" as const };
            }

            return { kind: "replay" as const, response: existing.response };
          }

          const transaction = await createTransactionRecord(client, {
            userId: user.id,
            type: "EXPENSE",
            categoryId: category.id,
            description: parsedBody.data.description,
            occurredOn,
            amountMinor: parsedBody.data.amount,
            currency: parsedBody.data.currency,
          });
          const responseBody = {
            success: true,
            message: `Expense recorded for ${user.username ? `@${user.username}` : "your account"}`,
            account: { username: user.username },
            transaction,
          };

          await client.shortcutsIdempotencyKey.create({
            data: {
              userId: user.id,
              key: keyResult.data,
              requestHash,
              response: responseBody,
              expiresAt: new Date(now.getTime() + IDEMPOTENCY_LIFETIME_MS),
            },
          });

          return { kind: "created" as const, response: responseBody };
        }, writeTransactionOptions);

        if (result.kind === "conflict") {
          return sendError(reply, 409, "IDEMPOTENCY_CONFLICT", "This Idempotency-Key was already used with different expense details");
        }

        return reply.code(result.kind === "replay" ? 200 : 201).send(
          result.kind === "replay"
            ? { ...result.response as object, message: "Expense was already recorded; the original result is returned", idempotentReplay: true }
            : result.response,
        );
      } catch (error) {
        if (error instanceof CurrencyLedgerError) {
          return sendError(
            reply,
            409,
            error.code,
            error.message,
          );
        }

        if (isUniqueConflict(error)) {
          const existing = await db.shortcutsIdempotencyKey.findUnique({
            where: { userId_key: { userId: user.id, key: keyResult.data } },
          });

          if (existing?.requestHash === requestHash && existing.expiresAt > new Date()) {
            return reply.code(200).send({
              ...existing.response as object,
              message: "Expense was already recorded; the original result is returned",
              idempotentReplay: true,
            });
          }

          if (existing) {
            return sendError(reply, 409, "IDEMPOTENCY_CONFLICT", "This Idempotency-Key was already used with different expense details");
          }
        }

        request.log.error({ err: error }, "Shortcut expense creation failed");
        Sentry.captureException(error);
        return sendError(reply, 500, "INTERNAL_ERROR", "Expense could not be recorded");
      }
    },
  );
};
