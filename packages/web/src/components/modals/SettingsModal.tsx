import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  Input,
  Label,
  Modal,
  Separator,
  Spinner,
  Surface,
  Switch,
  Tabs,
  TextField,
  toast,
} from "@heroui/react";
import { Plus, Trash2 } from "lucide-react";
import type {
  FontFamilyPreference,
  FontSizePreference,
  OpenBoardSettings,
  PermissionMode,
  PluginStateSummary,
  ThemePreference,
} from "@open-board/core";
import { useStudioSettings } from "@/lib/settings";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  const { settings, plugins, saving, updateSettings, registerPlugin, updatePlugin, removePlugin } =
    useStudioSettings();
  const [error, setError] = useState<string | null>(null);
  const [pluginDrafts, setPluginDrafts] = useState<Record<string, Record<string, string>>>({});
  const [pluginBusyId, setPluginBusyId] = useState<string | null>(null);

  const [addingPlugin, setAddingPlugin] = useState(false);
  const [newPluginPath, setNewPluginPath] = useState("");
  const [registeringPlugin, setRegisteringPlugin] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);

  const pluginErrorRef = useRef<HTMLDivElement | null>(null);

  const firstErrorPlugin = plugins.find((p) => p.status === "error" && Boolean(p.error)) ?? null;

  useEffect(() => {
    if (firstErrorPlugin?.error) {
      pluginErrorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [firstErrorPlugin?.id, firstErrorPlugin?.error]);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setRegisterError(null);
    const nextDrafts: Record<string, Record<string, string>> = {};
    for (const p of plugins) {
      const fields: Record<string, string> = {};
      for (const f of p.configFields ?? []) {
        const val = p.config?.[f.key];
        fields[f.key] = typeof val === "string" ? val : "";
      }
      nextDrafts[p.id] = fields;
    }
    setPluginDrafts(nextDrafts);
  }, [isOpen, plugins]);

  const applyChange = async (patch: Partial<OpenBoardSettings>) => {
    setError(null);
    try {
      await updateSettings(patch);
      toast.success("设置已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存设置失败，请稍后重试。");
    }
  };

  const getPluginConfigPatch = (plugin: PluginStateSummary): Record<string, unknown> => {
    const draft = pluginDrafts[plugin.id] ?? {};
    const out: Record<string, unknown> = { ...(plugin.config ?? {}) };
    for (const field of plugin.configFields ?? []) {
      if (field.key in draft) {
        out[field.key] = draft[field.key].trim();
      }
    }
    return out;
  };

  const handleTogglePlugin = async (plugin: PluginStateSummary, enabled: boolean) => {
    setError(null);
    setPluginBusyId(plugin.id);
    try {
      const updated = await updatePlugin(plugin.id, {
        enabled,
        config: getPluginConfigPatch(plugin),
      });
      if (updated.status === "active") {
        toast.success(`${updated.name} 插件已启用`);
      } else if (!enabled) {
        toast.info(`${updated.name} 插件已停用`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新插件失败，请重试。");
    } finally {
      setPluginBusyId(null);
    }
  };

  const handleSavePluginConfig = async (plugin: PluginStateSummary) => {
    setError(null);
    setPluginBusyId(plugin.id);
    try {
      const updated = await updatePlugin(plugin.id, {
        enabled: true,
        config: getPluginConfigPatch(plugin),
      });
      if (updated.status === "active") {
        toast.success(`${updated.name} 配置校验通过，已启用插件`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "校验插件配置失败，请重试。");
    } finally {
      setPluginBusyId(null);
    }
  };

  const handleRemovePlugin = async (plugin: PluginStateSummary) => {
    setError(null);
    setPluginBusyId(plugin.id);
    try {
      await removePlugin(plugin.id);
      toast.info(`已移除插件：${plugin.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "移除插件失败，请重试。");
    } finally {
      setPluginBusyId(null);
    }
  };

  const handleRegisterPlugin = async () => {
    const trimmed = newPluginPath.trim();
    if (!trimmed) {
      setRegisterError("请输入外部插件或知识库目录路径");
      return;
    }
    setRegisterError(null);
    setRegisteringPlugin(true);
    try {
      const added = await registerPlugin({ sourcePath: trimmed, enabled: false });
      toast.success(`已添加插件：${added.name}`);
      setNewPluginPath("");
      setAddingPlugin(false);
    } catch (err) {
      setRegisterError(err instanceof Error ? err.message : "添加插件失败，请检查路径。");
    } finally {
      setRegisteringPlugin(false);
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

            <Separator />

            {/* Generic Dynamic External Plugins Section */}
            <div className="flex flex-col gap-3" data-settings-plugins="true">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">扩展插件</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => {
                    setAddingPlugin((v) => !v);
                    setRegisterError(null);
                  }}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>添加插件</span>
                </Button>
              </div>

              {addingPlugin ? (
                <Surface variant="secondary" className="rounded-2xl p-4 flex flex-col gap-3">
                  <TextField
                    fullWidth
                    value={newPluginPath}
                    onChange={(v) => {
                      setNewPluginPath(v);
                      if (registerError) setRegisterError(null);
                    }}
                  >
                    <Label className="text-xs font-medium text-muted">外部插件目录路径</Label>
                    <div className="flex flex-col xs:flex-row xs:items-center gap-2">
                      <Input
                        variant="primary"
                        placeholder="/path/to/plugin"
                        className="flex-1 min-w-0 text-base md:text-sm font-mono"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        isPending={registeringPlugin}
                        isDisabled={registeringPlugin}
                        onPress={() => void handleRegisterPlugin()}
                        className="shrink-0"
                      >
                        {registeringPlugin ? <Spinner size="sm" color="current" /> : null}
                        <span>登记</span>
                      </Button>
                    </div>
                  </TextField>
                  {registerError ? (
                    <Alert status="danger" data-plugin-register-error="true">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Description className="text-xs">{registerError}</Alert.Description>
                      </Alert.Content>
                    </Alert>
                  ) : null}
                </Surface>
              ) : null}

              {plugins.length === 0 ? (
                <Surface variant="secondary" className="rounded-2xl p-4">
                  <p className="text-xs text-muted m-0">
                    尚未登记外部插件，点击右上角「添加插件」指定包含 open-board-plugin.json 的目录。
                  </p>
                </Surface>
              ) : (
                plugins.map((plugin) => {
                  const isBusy = pluginBusyId === plugin.id;
                  const fields = plugin.configFields ?? [];
                  const draft = pluginDrafts[plugin.id] ?? {};
                  return (
                    <Surface
                      key={plugin.id}
                      variant="secondary"
                      className="rounded-2xl p-4 flex flex-col gap-4"
                      data-plugin-card={plugin.id}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-medium text-foreground truncate">
                            {plugin.name}
                          </span>
                          <Chip
                            size="sm"
                            variant="soft"
                            color={
                              plugin.status === "active"
                                ? "success"
                                : plugin.status === "error"
                                  ? "danger"
                                  : "default"
                            }
                          >
                            <Chip.Label>
                              {plugin.status === "active"
                                ? "已启用"
                                : plugin.status === "error"
                                  ? "校验失败"
                                  : "未启用"}
                            </Chip.Label>
                          </Chip>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {plugin.sourcePath ? (
                            <Button
                              isIconOnly
                              size="sm"
                              variant="ghost"
                              aria-label={`移除插件 ${plugin.name}`}
                              isDisabled={isBusy}
                              onPress={() => void handleRemovePlugin(plugin)}
                            >
                              <Trash2 className="size-4 text-muted" aria-hidden="true" />
                            </Button>
                          ) : null}

                          <Switch
                            aria-label={`启用 ${plugin.name} 插件`}
                            isSelected={plugin.enabled}
                            isDisabled={isBusy}
                            onChange={(selected) => void handleTogglePlugin(plugin, selected)}
                          >
                            <Switch.Content>
                              <Switch.Control>
                                <Switch.Thumb />
                              </Switch.Control>
                            </Switch.Content>
                          </Switch>
                        </div>
                      </div>

                      {fields.map((field) => (
                        <TextField
                          key={field.key}
                          fullWidth
                          value={draft[field.key] ?? ""}
                          onChange={(val) =>
                            setPluginDrafts((prev) => ({
                              ...prev,
                              [plugin.id]: { ...(prev[plugin.id] ?? {}), [field.key]: val },
                            }))
                          }
                        >
                          <Label className="text-xs font-medium text-muted">{field.label}</Label>
                          <div className="flex flex-col xs:flex-row xs:items-center gap-2">
                            <Input
                              variant="primary"
                              placeholder={field.placeholder ?? ""}
                              className="flex-1 min-w-0 text-base md:text-sm font-mono"
                            />
                            <Button
                              size="sm"
                              variant="secondary"
                              isPending={isBusy}
                              isDisabled={isBusy}
                              onPress={() => void handleSavePluginConfig(plugin)}
                              className="shrink-0"
                            >
                              {isBusy ? <Spinner size="sm" color="current" /> : null}
                              <span>校验并应用</span>
                            </Button>
                          </div>
                        </TextField>
                      ))}

                      {plugin.status === "error" && plugin.error ? (
                        <div ref={firstErrorPlugin?.id === plugin.id ? pluginErrorRef : undefined}>
                          <Alert status="danger" data-plugin-error={plugin.id}>
                            <Alert.Indicator />
                            <Alert.Content>
                              <Alert.Title className="text-xs">插件未启用</Alert.Title>
                              <Alert.Description className="text-xs">
                                {plugin.error}
                              </Alert.Description>
                            </Alert.Content>
                          </Alert>
                        </div>
                      ) : null}
                    </Surface>
                  );
                })
              )}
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
