export type ShortcutTokenStatus = {
  active: boolean;
  createdAt: string | null;
  expiresAt: string | null;
  lastUsedAt: string | null;
};

type ShortcutTokenStatusResponse = {
  success: true;
  token: ShortcutTokenStatus;
};

type ShortcutTokenResponse = {
  success: true;
  token: string;
  expiresAt: string;
};

export class ShortcutSettingsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ShortcutSettingsError";
  }
}

async function getResponseError(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as {
      message?: unknown;
      error?: { message?: unknown } | string;
    };
    const message =
      typeof body.message === "string"
        ? body.message
        : typeof body.error === "object" && typeof body.error.message === "string"
          ? body.error.message
          : typeof body.error === "string"
            ? body.error
            : fallback;
    return new ShortcutSettingsError(message, response.status);
  } catch {
    return new ShortcutSettingsError(fallback, response.status);
  }
}

export async function getShortcutTokenStatus() {
  const response = await fetch("/api/account/shortcuts-token", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    throw await getResponseError(response, "Unable to load Shortcut token settings");
  }

  const body = (await response.json()) as ShortcutTokenStatusResponse;
  return body.token;
}

export async function createShortcutToken() {
  const response = await fetch("/api/account/shortcuts-token", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    throw await getResponseError(response, "Unable to create Shortcut token");
  }

  const body = (await response.json()) as ShortcutTokenResponse;
  return body;
}

export async function revokeShortcutToken() {
  const response = await fetch("/api/account/shortcuts-token", {
    method: "DELETE",
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    throw await getResponseError(response, "Unable to revoke Shortcut token");
  }
}
