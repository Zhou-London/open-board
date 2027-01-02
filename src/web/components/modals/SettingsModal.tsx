import { useRef, useState } from "react";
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
  LocalePreference,
  OpenBoardSettings,
  PermissionMode,
  ThemePreference,
} from "../../../core/types";
import { formatMessage, resolveLocale, useI18n } from "../../lib/i18n";
import { useOpenBoardSettings } from "../../lib/settings";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  const { settings, saving, updateSettings } = useOpenBoardSettings();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const savedToastIdRef = useRef<string | null>(null);

  const applyChange = async (patch: Partial<OpenBoardSettings>) => {
    if (saving) return;
    setError(null);
    const nextLocale = resolveLocale(patch.locale ?? settings.locale);
    try {
      const saved = await updateSettings(patch);
      if (savedToastIdRef.current) toast.close(savedToastIdRef.current);
      savedToastIdRef.current = toast.success(
        formatMessage(resolveLocale(saved.locale), "settings.saved"),
        { timeout: 2200 },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : formatMessage(nextLocale, "settings.saveError"));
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
            <Modal.Heading className="text-2xl font-semibold">{t("settings.title")}</Modal.Heading>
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

            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label id="settings-locale-label" className="text-sm font-medium text-foreground">
                  {t("settings.language")}
                </Label>
                <Tabs
                  selectedKey={settings.locale}
                  onSelectionChange={(key) => {
                    const val = String(key);
                    if (val === "system" || val === "zh" || val === "en") {
                      void applyChange({ locale: val as LocalePreference });
                    }
                  }}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-labelledby="settings-locale-label">
                      <Tabs.Tab id="system" data-testid="locale-system">
                        {t("settings.languageSystem")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="zh" data-testid="locale-zh">
                        {t("settings.languageZh")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="en" data-testid="locale-en">
                        {t("settings.languageEn")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <div className="flex flex-col gap-2">
                <Label id="settings-theme-label" className="text-sm font-medium text-foreground">
                  {t("settings.theme")}
                </Label>
                <Tabs
                  selectedKey={settings.theme}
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
                        {t("settings.themeSystem")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="light">
                        {t("settings.themeLight")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="dark">
                        {t("settings.themeDark")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <div className="flex flex-col gap-2">
                <Label id="settings-font-size-label" className="text-sm font-medium text-foreground">
                  {t("settings.fontSize")}
                </Label>
                <Tabs
                  selectedKey={settings.fontSize}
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
                        {t("settings.fontSizeSm")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="md" className="px-2 xs:px-4 whitespace-nowrap">
                        {t("settings.fontSizeMd")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="lg" className="px-2 xs:px-4 whitespace-nowrap">
                        {t("settings.fontSizeLg")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="xl" className="px-2 xs:px-4 whitespace-nowrap">
                        {t("settings.fontSizeXl")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <div className="flex flex-col gap-2">
                <Label id="settings-font-family-label" className="text-sm font-medium text-foreground">
                  {t("settings.fontFamily")}
                </Label>
                <Tabs
                  selectedKey={settings.fontFamily}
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
                        {t("settings.fontFamilyNoto")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="system" className="px-2 xs:px-4 whitespace-nowrap">
                        {t("settings.fontFamilySystem")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="wenkai" className="px-2 xs:px-4 whitespace-nowrap">
                        {t("settings.fontFamilyWenkai")}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>
            </div>

            <Separator />

            <div className="flex flex-col gap-2">
              <Label id="settings-perm-label" className="text-sm font-medium text-foreground">
                {t("settings.defaultPermission")}
              </Label>
              <Tabs
                selectedKey={settings.defaultPermissionMode}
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

            <Separator />

            <div className="flex flex-col gap-4">
              <Switch
                className="w-full"
                isSelected={settings.autoObserveOnPenIdle}
                onChange={(selected) => void applyChange({ autoObserveOnPenIdle: selected })}
              >
                <Switch.Content className="w-full justify-between">
                  <Label className="text-sm font-medium text-foreground">
                    {t("settings.autoObserve")}
                  </Label>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Content>
              </Switch>

              <div className="flex flex-col gap-2">
                <Label id="settings-idle-delay-label" className="text-sm font-medium text-foreground">
                  {t("settings.idleDelay")}
                </Label>
                <Tabs
                  selectedKey={delayChoice}
                  isDisabled={!settings.autoObserveOnPenIdle}
                  onSelectionChange={(key) => {
                    const ms = String(key) === "5000" ? 5000 : 3000;
                    void applyChange({ penIdleDelayMs: ms });
                  }}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-labelledby="settings-idle-delay-label">
                      <Tabs.Tab id="3000">
                        {t("settings.seconds", { count: 3 })}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="5000">
                        {t("settings.seconds", { count: 5 })}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>

              <Switch
                className="w-full"
                isSelected={settings.penOnly}
                onChange={(selected) => void applyChange({ penOnly: selected })}
              >
                <Switch.Content className="w-full justify-between">
                  <Label className="text-sm font-medium text-foreground">
                    {t("settings.penOnly")}
                  </Label>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Content>
              </Switch>
            </div>
          </Modal.Body>

          <Modal.Footer>
            <Button variant="primary" onPress={onClose}>
              {t("common.done")}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
