import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";

import { ActionButton } from "../../components/ui/ActionButton";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { copyTextToClipboard } from "../auth/clipboard";
import {
  createShortcutToken,
  getShortcutTokenStatus,
  revokeShortcutToken,
  ShortcutSettingsError,
  type ShortcutTokenStatus,
} from "./shortcuts-api";

type DialogMode = "replace" | "revoke" | null;

function formatDate(value: string | null) {
  if (!value) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
  }).format(new Date(value));
}

export function ShortcutsTokenSettings() {
  const [status, setStatus] = useState<ShortcutTokenStatus | null>(null);
  const [isAvailable, setIsAvailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let isMounted = true;

    void getShortcutTokenStatus()
      .then((nextStatus) => {
        if (isMounted) {
          setStatus(nextStatus);
          setIsAvailable(true);
        }
      })
      .catch((requestError: unknown) => {
        if (!isMounted) {
          return;
        }

        if (requestError instanceof ShortcutSettingsError && requestError.status === 404) {
          setIsAvailable(false);
          return;
        }

        setIsAvailable(true);
        setError(requestError instanceof Error ? requestError.message : "Unable to load token settings");
      })
      .finally(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  async function handleCreateToken() {
    setIsWorking(true);
    setError(null);
    setNotice(null);

    try {
      const created = await createShortcutToken();
      setRevealedToken(created.token);
      setStatus({
        active: true,
        createdAt: new Date().toISOString(),
        expiresAt: created.expiresAt,
        lastUsedAt: null,
      });
      setNotice("Copy the token now. It will not be shown again.");
      setCopied(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to create token");
    } finally {
      setIsWorking(false);
      setDialogMode(null);
    }
  }

  async function handleRevokeToken() {
    setIsWorking(true);
    setError(null);

    try {
      await revokeShortcutToken();
      setStatus({ active: false, createdAt: null, expiresAt: null, lastUsedAt: null });
      setRevealedToken(null);
      setNotice("Shortcut token revoked.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to revoke token");
    } finally {
      setIsWorking(false);
      setDialogMode(null);
    }
  }

  async function handleCopyToken() {
    if (!revealedToken) {
      return;
    }

    try {
      await copyTextToClipboard(revealedToken);
      setCopied(true);
      setNotice("Token copied.");
    } catch {
      setError("Clipboard access is unavailable. Select and copy the token instead.");
    }
  }

  if (isLoading || !isAvailable) {
    return null;
  }

  const isDialogOpen = dialogMode !== null;
  const isRevokeDialog = dialogMode === "revoke";

  return (
    <>
      <section className="profile-section shortcuts-token-settings" aria-labelledby="shortcuts-token-title">
        <h2 id="shortcuts-token-title">Apple Pay Shortcuts</h2>

        <div className="shortcuts-token-settings__body">
          <div className="shortcuts-token-settings__status">
            <span className="shortcuts-token-settings__icon" aria-hidden="true">
              <ShieldCheck />
            </span>
            <div>
              <strong>{status?.active ? "Token active" : "No active token"}</strong>
              <span>
                {status?.active
                  ? `Expires ${formatDate(status.expiresAt)}`
                  : "Personal access for your iOS Shortcut"}
              </span>
            </div>
          </div>

          {revealedToken ? (
            <div className="shortcuts-token-settings__secret">
              <code>{revealedToken}</code>
              <ActionButton
                className="shortcuts-token-settings__icon-button"
                shape="icon"
                type="button"
                aria-label={copied ? "Token copied" : "Copy token"}
                title={copied ? "Copied" : "Copy token"}
                onClick={() => void handleCopyToken()}
              >
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              </ActionButton>
            </div>
          ) : null}

          {error ? <p className="shortcuts-token-settings__message shortcuts-token-settings__message--error" role="alert">{error}</p> : null}
          {notice ? <p className="shortcuts-token-settings__message" role="status">{notice}</p> : null}

          <div className="shortcuts-token-settings__actions">
            <ActionButton
              className="shortcuts-token-settings__button"
              type="button"
              disabled={isWorking}
              onClick={() => status?.active ? setDialogMode("replace") : void handleCreateToken()}
            >
              {status?.active ? <RotateCcw aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
              {status?.active ? "Replace token" : "Create token"}
            </ActionButton>
            {status?.active ? (
              <ActionButton
                className="shortcuts-token-settings__button shortcuts-token-settings__button--danger"
                type="button"
                disabled={isWorking}
                onClick={() => setDialogMode("revoke")}
              >
                <Trash2 aria-hidden="true" />
                Revoke
              </ActionButton>
            ) : null}
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={isDialogOpen}
        title={isRevokeDialog ? "Revoke Shortcut token?" : "Replace Shortcut token?"}
        description={isRevokeDialog
          ? "Your iOS Shortcut will stop working until you create a new token."
          : "The current token will stop working immediately. The new token will only be shown once."}
        confirmLabel={isRevokeDialog ? "Revoke token" : "Replace token"}
        cancelLabel="Cancel"
        icon={isRevokeDialog ? <Trash2 /> : <RotateCcw />}
        tone={isRevokeDialog ? "danger" : "warning"}
        confirmTone={isRevokeDialog ? "danger" : "default"}
        isConfirming={isWorking}
        onCancel={() => setDialogMode(null)}
        onConfirm={isRevokeDialog ? handleRevokeToken : handleCreateToken}
      />
    </>
  );
}
