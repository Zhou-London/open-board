import { useState } from "react";
import {
  Alert,
  Button,
  Label,
  Modal,
  Separator,
  Switch,
  Tabs,
  toast,
} from "@heroui/react";
import type {
  FontFamilyPreference,
  FontSizePreference,
  OpenBoardSettings,
  PermissionMode,
  ThemePreference,
} from "../../../core/types";
import { useStudioSettings } from "../../lib/settings";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  const { settings, saving, updateSettings } = useStudioSettings();
  const [error, setError] = useState<string | null>(null);

  const applyChange = async (patch: Partial<OpenBoardSettings>) => {
    setError(null);
    try {
      await updateSettings(patch);
      toast.success("设置已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存设置失败，请稍后重试。");
    }
  };

  const delayChoice = settings.penIdleDelayMs > 4000 ? "5000" : "3000";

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
            <Modal.Heading className="text-2xl font-semibold">工作台设置</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-6 pt-2">
            {error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}

            {/* Theme, Reading Font Size & Family */}
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label id="settings-theme-label" className="text-sm font-medium text-foreground">
                  外观主题
                </Label>
                <Tabs
                  selectedKey={settings.theme}
                  isDisabled={saving}
                  onSelectionChange={(key) => {
                    const val = String(key);
                    if (val === "system" || val === "light" || val === "dark") {
                      void applyChange({ theme: val as ThemePreference });
                    }
                  }}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-labelledby="settings-theme-label">
                      <Tabs.Tab id="system">
                        跟随系统
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="light">
                        浅色
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="dark">
                        深色
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <div className="flex flex-col gap-2">
                <Label id="settings-font-size-label" className="text-sm font-medium text-foreground">
                  阅读字号
                </Label>
                <Tabs
                  selectedKey={settings.fontSize}
                  isDisabled={saving}
                  onSelectionChange={(key) => {
                    const val = String(key);
                    if (val === "sm" || val === "md" || val === "lg" || val === "xl") {
                      void applyChange({ fontSize: val as FontSizePreference });
                    }
                  }}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-labelledby="settings-font-size-label">
                      <Tabs.Tab id="sm" className="px-2 xs:px-4 whitespace-nowrap">
                        小
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="md" className="px-2 xs:px-4 whitespace-nowrap">
                        标准
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="lg" className="px-2 xs:px-4 whitespace-nowrap">
                        大
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="xl" className="px-2 xs:px-4 whitespace-nowrap">
                        特大
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <div className="flex flex-col gap-2">
                <Label id="settings-font-family-label" className="text-sm font-medium text-foreground">
                  阅读字体
                </Label>
                <Tabs
                  selectedKey={settings.fontFamily}
                  isDisabled={saving}
                  onSelectionChange={(key) => {
                    const val = String(key);
                    if (val === "noto-sans" || val === "system" || val === "wenkai") {
                      void applyChange({ fontFamily: val as FontFamilyPreference });
                    }
                  }}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-labelledby="settings-font-family-label">
                      <Tabs.Tab id="noto-sans" className="px-2 xs:px-4 whitespace-nowrap">
                        思源黑体
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="system" className="px-2 xs:px-4 whitespace-nowrap">
                        系统默认
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="wenkai" className="px-2 xs:px-4 whitespace-nowrap">
                        霞鹜文楷
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>
            </div>

            <Separator />

            {/* Default Permission Mode */}
            <div className="flex flex-col gap-2">
              <Label id="settings-perm-label" className="text-sm font-medium text-foreground">
                新建会话默认权限
              </Label>
              <Tabs
                selectedKey={settings.defaultPermissionMode}
                isDisabled={saving}
                onSelectionChange={(key) => {
                  const val = String(key);
                  if (val === "auto" || val === "ask") {
                    void applyChange({ defaultPermissionMode: val as PermissionMode });
                  }
                }}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-labelledby="settings-perm-label">
                    <Tabs.Tab id="auto">
                      自动放行
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="ask">
                      逐项审批
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>

            <Separator />

            {/* Pen & Ink settings */}
            <div className="flex flex-col gap-4">
              <Switch
                className="w-full"
                isSelected={settings.autoObserveOnPenIdle}
                isDisabled={saving}
                onChange={(selected) => void applyChange({ autoObserveOnPenIdle: selected })}
              >
                <Switch.Content className="w-full justify-between">
                  <Label className="text-sm font-medium text-foreground">停笔自动看图</Label>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Content>
              </Switch>

              <div className="flex flex-col gap-2">
                <Label id="settings-idle-delay-label" className="text-sm font-medium text-foreground">
                  停笔等待时长
                </Label>
                <Tabs
                  selectedKey={delayChoice}
                  isDisabled={saving || !settings.autoObserveOnPenIdle}
                  onSelectionChange={(key) => {
                    const ms = String(key) === "5000" ? 5000 : 3000;
                    void applyChange({ penIdleDelayMs: ms });
                  }}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-labelledby="settings-idle-delay-label">
                      <Tabs.Tab id="3000">
                        3 秒
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="5000">
                        5 秒
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <Switch
                className="w-full"
                isSelected={settings.penOnly}
                isDisabled={saving}
                onChange={(selected) => void applyChange({ penOnly: selected })}
              >
                <Switch.Content className="w-full justify-between">
                  <Label className="text-sm font-medium text-foreground">仅手写笔绘画</Label>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Content>
              </Switch>
            </div>
          </Modal.Body>

          <Modal.Footer>
            <Button variant="primary" onPress={onClose}>
              完成
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
