import { useEffect, useState } from "react";
import {
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  Tabs,
  TextArea,
  TextField,
} from "@heroui/react";
import type { CardVariant } from "../../../core/types";
import { useI18n } from "../../lib/i18n";

interface NewCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (params: { title: string; markdown: string; variant: CardVariant }) => void;
}

export function NewCardModal({ isOpen, onClose, onCreate }: NewCardModalProps) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [variant, setVariant] = useState<CardVariant>("note");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTitle("");
    setMarkdown("");
    setVariant("note");
    setError(null);
  }, [isOpen]);

  const handleSubmit = () => {
    if (!markdown.trim()) {
      setError(t("newCard.contentRequired"));
      return;
    }
    onCreate({
      title:
        title.trim() ||
        (variant === "annotation"
          ? t("newCard.defaultAnnotationTitle")
          : t("newCard.defaultNoteTitle")),
      markdown: markdown.trim(),
      variant,
    });
    onClose();
  };

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      variant="blur"
    >
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading className="text-2xl font-semibold">{t("newCard.title")}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-5 pt-2">
            <div className="flex flex-col gap-2">
              <Label id="new-card-variant-label" className="text-sm font-medium text-foreground">
                {t("newCard.variantLabel")}
              </Label>
              <Tabs
                selectedKey={variant}
                onSelectionChange={(key) => {
                  const val = String(key);
                  if (val === "note" || val === "annotation") setVariant(val);
                }}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-labelledby="new-card-variant-label">
                    <Tabs.Tab id="note">
                      {t("newCard.variantNote")}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="annotation">
                      {t("newCard.variantAnnotation")}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>

            <TextField fullWidth value={title} onChange={setTitle}>
              <Label className="text-sm font-medium text-foreground">
                {t("newCard.fieldTitle")}
              </Label>
              <Input
                variant="secondary"
                placeholder={t("newCard.fieldTitlePlaceholder")}
                className="text-base md:text-sm"
              />
            </TextField>

            <TextField
              fullWidth
              isInvalid={Boolean(error)}
              value={markdown}
              onChange={(val) => {
                setMarkdown(val);
                if (error && val.trim()) setError(null);
              }}
            >
              <Label className="text-sm font-medium text-foreground">
                {t("newCard.fieldContent")}
              </Label>
              <TextArea
                variant="secondary"
                rows={5}
                placeholder={t("newCard.fieldContentPlaceholder")}
                className="text-base md:text-sm"
              />
              {error ? <FieldError>{error}</FieldError> : null}
            </TextField>
          </Modal.Body>

          <Modal.Footer>
            <Button variant="ghost" onPress={onClose}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onPress={handleSubmit}>
              {t("newCard.submit")}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
