import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  Switch,
  TextField,
} from "@heroui/react";
import type { PromoteWidgetRequest, WidgetManifest } from "../../../core/types";
import { useI18n } from "../../lib/i18n";

interface PromoteWidgetModalProps {
  manifest: WidgetManifest | null;
  onClose: () => void;
  onPromote: (sourceType: string, payload: PromoteWidgetRequest) => Promise<void>;
}

const SLUG_RE = /^[a-z][a-z0-9-]{1,47}$/;

export function PromoteWidgetModal({ manifest, onClose, onPromote }: PromoteWidgetModalProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [targetType, setTargetType] = useState("");
  const [description, setDescription] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [typeError, setTypeError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!manifest) return;
    setName(manifest.name);
    setTargetType(manifest.type);
    setDescription(manifest.description);
    setOverwrite(false);
    setTypeError(null);
    setNameError(null);
    setSubmitError(null);
  }, [manifest]);

  const validateSlug = (val: string): string | null => {
    const clean = val.trim().toLowerCase();
    if (!clean) return t("promote.typeRequired");
    if (!SLUG_RE.test(clean)) return t("promote.typeFormatError");
    if (["ai-chat", "ink-group", "card", "file-preview"].includes(clean)) {
      return t("promote.typeReservedError");
    }
    return null;
  };

  const handleSubmit = async () => {
    if (!manifest) return;
    const cleanName = name.trim();
    const cleanType = targetType.trim().toLowerCase();
    const nextNameErr = cleanName ? null : t("promote.nameRequired");
    const nextTypeErr = validateSlug(cleanType);
    setNameError(nextNameErr);
    setTypeError(nextTypeErr);
    if (nextNameErr || nextTypeErr) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      await onPromote(manifest.type, {
        targetType: cleanType,
        name: cleanName,
        description: description.trim() || cleanName,
        overwrite,
      });
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t("promote.submitError"));
    } finally {
      setSubmitting(false);
    }
  };

  const isConflictError = Boolean(
    submitError && (submitError.includes("已存在") || submitError.toLowerCase().includes("exist")),
  );

  return (
    <Modal.Backdrop
      isOpen={Boolean(manifest)}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
      variant="blur"
    >
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading className="text-2xl font-semibold">{t("promote.title")}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-5 pt-2">
            {submitError ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{submitError}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}

            <TextField
              fullWidth
              isInvalid={Boolean(nameError)}
              value={name}
              onChange={(val) => {
                setName(val);
                if (nameError && val.trim()) setNameError(null);
              }}
            >
              <Label className="text-sm font-medium text-foreground">{t("promote.nameLabel")}</Label>
              <Input
                variant="secondary"
                placeholder={t("promote.namePlaceholder")}
                className="text-base md:text-sm"
              />
              {nameError ? <FieldError>{nameError}</FieldError> : null}
            </TextField>

            <TextField
              fullWidth
              isInvalid={Boolean(typeError)}
              value={targetType}
              onChange={(val) => {
                setTargetType(val);
                setTypeError(validateSlug(val));
              }}
            >
              <Label className="text-sm font-medium text-foreground">{t("promote.typeLabel")}</Label>
              <Input
                variant="secondary"
                placeholder={t("promote.typePlaceholder")}
                className="font-mono text-base md:text-sm"
              />
              {typeError ? <FieldError>{typeError}</FieldError> : null}
            </TextField>

            <TextField fullWidth value={description} onChange={setDescription}>
              <Label className="text-sm font-medium text-foreground">{t("promote.descLabel")}</Label>
              <Input
                variant="secondary"
                placeholder={t("promote.descPlaceholder")}
                className="text-base md:text-sm"
              />
            </TextField>

            {isConflictError ? (
              <Switch isSelected={overwrite} onChange={setOverwrite} className="w-full">
                <Switch.Content className="w-full justify-between">
                  <Label className="text-sm font-medium text-foreground">
                    {t("promote.overwrite")}
                  </Label>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Content>
              </Switch>
            ) : null}
          </Modal.Body>

          <Modal.Footer>
            <Button variant="ghost" onPress={onClose} isDisabled={submitting}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              isPending={submitting}
              isDisabled={submitting}
              onPress={() => void handleSubmit()}
            >
              {submitting ? <Spinner size="sm" color="current" /> : null}
              <span>{t("promote.submit")}</span>
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
