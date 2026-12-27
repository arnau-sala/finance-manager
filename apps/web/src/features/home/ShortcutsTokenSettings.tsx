import { type ReactNode, useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound, RotateCcw, Trash2 } from "lucide-react";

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

type DialogMode = "create" | "reset" | "revoke" | "reveal" | null;

type RenderActionOptions = {
  label: string;
  icon: ReactNode;
  tone?: "default" | "danger";
  onClick: () => void;
};

type ShortcutsTokenSettingsProps = {
  onAvailabilityChange: (available: boolean) => void;
  renderAction: (options: RenderActionOptions) => ReactNode;
};

export function ShortcutsTokenSettings({
  onAvailabilityChange,
  renderAction,
}: ShortcutsTokenSettingsProps) {
  const [status, setStatus] = useState<ShortcutTokenStatus | null>(null);
  const [isAvailable, setIsAvailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [statusLoadFailed, setStatusLoadFailed] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let isMounted = true;

    void getShortcutTokenStatus()
      .then((nextStatus) => {
        if (isMounted) {
          setStatus(nextStatus);
          setIsAvailable(true);
          setStatusLoadFailed(false);
          onAvailabilityChange(true);
        }
      })
      .catch((requestError: unknown) => {
        if (!isMounted) {
          return;
        }

        if (requestError instanceof ShortcutSettingsError && requestError.status === 404) {
          setIsAvailable(false);
          onAvailabilityChange(false);
          return;
        }

        setIsAvailable(true);
        setStatusLoadFailed(true);
        onAvailabilityChange(true);
        setError(requestError instanceof Error ? requestError.message : "Unable to load token settings");
      })
      .finally(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, [onAvailabilityChange]);

  async function handleCreateToken() {
    setIsWorking(true);
    setError(null);

    try {
      const created = await createShortcutToken();
      setRevealedToken(created.token);
      setStatus({
        active: true,
        createdAt: new Date().toISOString(),
        expiresAt: created.expiresAt,
        lastUsedAt: null,
      });
      setCopied(false);
      setDialogMode("reveal");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to create token");
    } finally {
      setIsWorking(false);
    }
  }

  async function handleRevokeToken() {
    setIsWorking(true);
    setError(null);

    try {
      await revokeShortcutToken();
      setStatus({ active: false, createdAt: null, expiresAt: null, lastUsedAt: null });
      setRevealedToken(null);
      setDialogMode(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to revoke token");
    } finally {
      setIsWorking(false);
    }
  }

  async function handleCopyToken() {
    if (!revealedToken) {
      return;
    }

    try {
      await copyTextToClipboard(revealedToken);
      setCopied(true);
      setError(null);

      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }

      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 1600);
    } catch {
      setError("Clipboard access is unavailable. Select and copy the token instead.");
    }
  }

  function closeDialog() {
    if (isWorking) {
      return;
    }

    setDialogMode(null);
    setRevealedToken(null);
    setCopied(false);
    setError(null);
  }

  if (isLoading || !isAvailable) {
    return null;
  }

  const isActive = status?.active ?? false;
  const isCreateDialogOpen = dialogMode === "create" || dialogMode === "reset";
  const isRevokeDialogOpen = dialogMode === "revoke";
  const isRevealDialogOpen = dialogMode === "reveal" && revealedToken !== null;

  return (
    <>
      {!statusLoadFailed
        ? renderAction({
            label: isActive ? "Reset Shortcut token" : "Create Shortcut token",
            icon: isActive ? <RotateCcw aria-hidden="true" /> : <KeyRound aria-hidden="true" />,
            onClick: () => {
              setError(null);
              setDialogMode(isActive ? "reset" : "create");
            },
          })
        : null}
      {isActive && !statusLoadFailed
        ? renderAction({
            label: "Revoke Shortcut token",
            icon: <Trash2 aria-hidden="true" />,
            tone: "danger",
            onClick: () => {
              setError(null);
              setDialogMode("revoke");
            },
          })
        : null}
      {error && !dialogMode ? (
        <p className="shortcuts-token-settings__message shortcuts-token-settings__message--error" role="alert">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        key={dialogMode === "reset" ? "reset-shortcut-token" : "create-shortcut-token"}
        open={isCreateDialogOpen}
        title={dialogMode === "reset" ? "Reset Shortcut token?" : "Create Shortcut token?"}
        description={dialogMode === "reset"
          ? "The current token will stop working immediately\nYour new token will be shown once"
          : "This creates private access for your iOS Shortcut\nThe token will be shown once"}
        confirmLabel={dialogMode === "reset" ? "Reset token" : "Create token"}
        confirmingLabel={dialogMode === "reset" ? "Resetting" : "Creating"}
        cancelLabel="Cancel"
        icon={dialogMode === "reset" ? <RotateCcw /> : <KeyRound />}
        isConfirming={isWorking}
        error={error}
        onCancel={closeDialog}
        onConfirm={handleCreateToken}
      />

      <ConfirmDialog
        open={isRevokeDialogOpen}
        title="Revoke Shortcut token?"
        description="Your iOS Shortcut will stop working until you create a new token."
        confirmLabel="Revoke token"
        confirmingLabel="Revoking"
        cancelLabel="Cancel"
        icon={<Trash2 />}
        tone="danger"
        confirmTone="danger"
        isConfirming={isWorking}
        error={error}
        onCancel={closeDialog}
        onConfirm={handleRevokeToken}
      />

      <ConfirmDialog
        open={isRevealDialogOpen}
        role="dialog"
        title="Save your Shortcut token"
        description="Copy and save it now. It cannot be shown again."
        confirmLabel="Done"
        cancelLabel="Close"
        icon={<KeyRound />}
        error={error}
        onCancel={closeDialog}
        onConfirm={closeDialog}
      >
        <div className="auth-recovery-code-card shortcuts-token-reveal-card">
          <div className="auth-recovery-code-card__heading">
            <span>
              <KeyRound aria-hidden="true" />
              Shortcut token
            </span>
            <span>Shown once</span>
          </div>
          <code className="shortcuts-token-reveal-value">{revealedToken}</code>
          <ActionButton
            className={`auth-recovery-code-copy${copied ? " is-copied" : ""}`}
            type="button"
            onClick={() => void handleCopyToken()}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? "Copied" : "Copy token"}
          </ActionButton>
        </div>
        <div className="auth-recovery-code-notice shortcuts-token-reveal-notice">
          <strong>Keep it somewhere safe</strong>
          <span>
            Anyone with this token can add expenses to your account
            <br />
            Reset it immediately if it is lost or exposed
          </span>
        </div>
      </ConfirmDialog>
    </>
  );
}
