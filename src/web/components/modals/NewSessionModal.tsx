import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  FieldError,
  Input,
  Label,
  ListBox,
  Modal,
  Select,
  Spinner,
  Tabs,
  TextField,
} from "@heroui/react";
import type { AcpAgentProfile, PermissionMode } from "../../../core/types";
import { useI18n } from "../../lib/i18n";

interface NewSessionModalProps {
  isOpen: boolean;
  agents: AcpAgentProfile[];
  initialAgentId: string;
  recentCwds: string[];
  defaultPermissionMode: PermissionMode;
  onClose: () => void;
  onCreate: (params: {
    agentId: string;
    cwd: string;
    title: string;
    permissionMode: PermissionMode;
  }) => Promise<void>;
}

export function NewSessionModal({
  isOpen,
  agents,
  initialAgentId,
  recentCwds,
  defaultPermissionMode,
  onClose,
  onCreate,
}: NewSessionModalProps) {
  const { t } = useI18n();
  const [agentId, setAgentId] = useState(initialAgentId);
  const [cwd, setCwd] = useState(recentCwds[0] ?? "");
  const [title, setTitle] = useState("");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(defaultPermissionMode);
  const [cwdError, setCwdError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setAgentId(initialAgentId || agents.find((a) => a.installed)?.id || agents[0]?.id || "agy");
    setCwd((prev) => prev || recentCwds[0] || agents[0]?.defaultCwd || "");
    setTitle("");
    setPermissionMode(defaultPermissionMode);
    setCwdError(null);
    setSubmitError(null);
  }, [isOpen, initialAgentId, recentCwds, agents, defaultPermissionMode]);

  const handleSubmit = async () => {
    const cleanCwd = cwd.trim();
    if (!cleanCwd) {
      setCwdError(t("newSession.cwdError"));
      return;
    }
    setCwdError(null);
    setSubmitError(null);
    setSubmitting(true);
    try {
      await onCreate({
        agentId,
        cwd: cleanCwd,
        title: title.trim(),
        permissionMode,
      });
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t("newSession.submitError"));
    } finally {
      setSubmitting(false);
    }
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
            <Modal.Heading className="text-2xl font-semibold">
              {t("newSession.title")}
            </Modal.Heading>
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

            <div className="flex flex-col gap-2">
              <Label id="new-session-agent-label" className="text-sm font-medium text-foreground">
                {t("newSession.agentLabel")}
              </Label>
              <Select
                aria-labelledby="new-session-agent-label"
                variant="secondary"
                value={agentId}
                onChange={(val) => {
                  if (val) setAgentId(String(val));
                }}
              >
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox className="max-h-72 overflow-y-auto">
                    {agents.map((ag) => (
                      <ListBox.Item
                        key={ag.id}
                        id={ag.id}
                        textValue={ag.name}
                        isDisabled={!ag.installed}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className="truncate">{ag.name}</span>
                          <Chip
                            size="sm"
                            variant="soft"
                            color={ag.installed ? "success" : "default"}
                          >
                            <Chip.Label>
                              {ag.installed ? t("common.ready") : t("common.notInstalled")}
                            </Chip.Label>
                          </Chip>
                        </div>
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>

            <TextField
              fullWidth
              isInvalid={Boolean(cwdError)}
              value={cwd}
              onChange={(val) => {
                setCwd(val);
                if (cwdError && val.trim()) setCwdError(null);
              }}
            >
              <Label className="text-sm font-medium text-foreground">
                {t("newSession.cwdLabel")}
              </Label>
              <Input
                variant="secondary"
                placeholder="/path/to/your-project"
                className="font-mono text-base md:text-sm"
              />
              {cwdError ? <FieldError>{cwdError}</FieldError> : null}
            </TextField>

            {recentCwds.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {recentCwds.slice(0, 5).map((dir) => (
                  <Button
                    key={dir}
                    size="sm"
                    variant={cwd === dir ? "secondary" : "ghost"}
                    onPress={() => {
                      setCwd(dir);
                      setCwdError(null);
                    }}
                    className="font-mono text-xs max-w-full"
                  >
                    <span className="truncate max-w-56">{dir}</span>
                  </Button>
                ))}
              </div>
            ) : null}

            <TextField fullWidth value={title} onChange={setTitle}>
              <Label className="text-sm font-medium text-foreground">
                {t("newSession.titleLabel")}
              </Label>
              <Input
                variant="secondary"
                placeholder={t("newSession.titlePlaceholder")}
                className="text-base md:text-sm"
              />
            </TextField>

            <div className="flex flex-col gap-2">
              <Label id="new-session-perm-label" className="text-sm font-medium text-foreground">
                {t("newSession.permissionLabel")}
              </Label>
              <Tabs
                selectedKey={permissionMode}
                onSelectionChange={(key) => {
                  const val = String(key);
                  if (val === "auto" || val === "ask") setPermissionMode(val);
                }}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-labelledby="new-session-perm-label">
                    <Tabs.Tab id="auto">
                      {t("settings.permissionAuto")}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="ask">
                      {t("settings.permissionAsk")}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>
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
              <span>{t("newSession.submit")}</span>
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
