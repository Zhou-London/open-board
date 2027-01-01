import { useState } from "react";
import { Alert, Button, Modal, Spinner, Surface } from "@heroui/react";
import type { PermissionRequestEvent } from "../../../core/types";
import { useI18n } from "../../lib/i18n";

interface PermissionModalProps {
  request: PermissionRequestEvent | null;
  onResolve: (requestId: string, decision: "allow_once" | "reject") => Promise<void>;
}

export function PermissionModal({ request, onResolve }: PermissionModalProps) {
  const { t } = useI18n();
  const [submitting, setSubmitting] = useState<"allow_once" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleDecision = async (decision: "allow_once" | "reject") => {
    if (!request || submitting) return;
    setSubmitting(decision);
    setError(null);
    try {
      await onResolve(request.requestId, decision);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("permission.submitError"));
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <Modal.Backdrop
      isOpen={Boolean(request)}
      isDismissable={false}
      variant="blur"
    >
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading className="text-base md:text-2xl font-semibold">
              {t("permission.title")}
            </Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-4 pt-2">
            {error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}

            {request ? (
              <>
                <p className="text-sm font-medium text-foreground m-0">
                  {request.title || request.toolName}
                </p>
                {request.description ? (
                  <p className="text-sm text-muted m-0">{request.description}</p>
                ) : null}

                {request.command || request.targetPath ? (
                  <Surface variant="secondary" className="rounded-2xl p-4">
                    <pre className="m-0 font-mono text-xs overflow-x-auto whitespace-pre-wrap break-all text-foreground">
                      {request.command ?? request.targetPath}
                    </pre>
                  </Surface>
                ) : null}
              </>
            ) : null}
          </Modal.Body>

          <Modal.Footer>
            <Button
              variant="secondary"
              isPending={submitting === "reject"}
              isDisabled={submitting !== null}
              onPress={() => void handleDecision("reject")}
            >
              {submitting === "reject" ? <Spinner size="sm" color="current" /> : null}
              <span>{t("permission.reject")}</span>
            </Button>
            <Button
              variant="primary"
              isPending={submitting === "allow_once"}
              isDisabled={submitting !== null}
              onPress={() => void handleDecision("allow_once")}
            >
              {submitting === "allow_once" ? <Spinner size="sm" color="current" /> : null}
              <span>{t("permission.allow")}</span>
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
