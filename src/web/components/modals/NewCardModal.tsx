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

interface NewCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (params: { title: string; markdown: string; variant: CardVariant }) => void;
}

export function NewCardModal({ isOpen, onClose, onCreate }: NewCardModalProps) {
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
      setError("请填写卡片内容。");
      return;
    }
    onCreate({
      title: title.trim() || (variant === "annotation" ? "批注便签" : "白板笔记"),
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
            <Modal.Heading className="text-2xl font-semibold">新建白板卡片</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-5 pt-2">
            <div className="flex flex-col gap-2">
              <Label id="new-card-variant-label" className="text-sm font-medium text-foreground">
                卡片样式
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
                      常规卡片
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="annotation">
                      重点批注
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>

            <TextField fullWidth value={title} onChange={setTitle}>
              <Label className="text-sm font-medium text-foreground">标题</Label>
              <Input
                variant="secondary"
                placeholder="输入卡片标题"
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
              <Label className="text-sm font-medium text-foreground">内容（支持 Markdown 与 LaTeX）</Label>
              <TextArea
                variant="secondary"
                rows={5}
                placeholder="输入要点、公式或摘录…"
                className="text-base md:text-sm"
              />
              {error ? <FieldError>{error}</FieldError> : null}
            </TextField>
          </Modal.Body>

          <Modal.Footer>
            <Button variant="ghost" onPress={onClose}>
              取消
            </Button>
            <Button variant="primary" onPress={handleSubmit}>
              添加到白板
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
