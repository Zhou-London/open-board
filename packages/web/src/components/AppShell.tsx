import { useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Button,
  Dropdown,
  Label,
  Separator,
  Tabs,
  Tooltip,
} from "@heroui/react";
import { ArrowLeft, MoreHorizontal, Moon, Settings, Sun } from "lucide-react";
import { SettingsModal } from "@/components/modals/SettingsModal";
import { useStudioSettings } from "@/lib/settings";
import { useTheme } from "@/lib/theme";

export interface AppShellOverflowItem {
  id: string;
  label: string;
  onAction: () => void;
}

interface AppShellProps {
  title: string;
  backTo?: string;
  backLabel?: string;
  headerMeta?: ReactNode;
  headerActions?: ReactNode;
  mobileOverflowItems?: AppShellOverflowItem[];
  fullBleed?: boolean;
  showNavSwitcher?: boolean;
  children: ReactNode;
}

export function AppShell({
  title,
  backTo,
  backLabel = "返回",
  headerMeta,
  headerActions,
  mobileOverflowItems,
  fullBleed = false,
  showNavSwitcher = false,
  children,
}: AppShellProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { resolved } = useTheme();
  const { plugins, updateSettings } = useStudioSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const activePlugins = plugins.filter((p) => p.status === "active" && p.basePath && p.navLabel);
  const hasPluginError = plugins.some((p) => p.status === "error");

  const activeNavKey = (() => {
    for (const p of activePlugins) {
      if (p.basePath && location.pathname.startsWith(p.basePath)) {
        return p.id;
      }
    }
    return "__boards__";
  })();

  const handleToggleTheme = () => {
    const nextTheme = resolved === "dark" ? "light" : "dark";
    void updateSettings({ theme: nextTheme }).catch(() => {
      // Theme already applied optimistically
    });
  };

  const handleNavChange = (key: string) => {
    if (key === "__boards__") {
      navigate("/");
      return;
    }
    const found = activePlugins.find((p) => p.id === key);
    if (found?.basePath) {
      navigate(found.basePath);
    }
  };

  const themeMenuLabel = resolved === "dark" ? "浅色模式" : "深色模式";
  const pageMobileItems = mobileOverflowItems ?? [];
  const hasUnifiedMobileActions = mobileOverflowItems !== undefined;
  const shouldShowNav = showNavSwitcher && activePlugins.length > 0;

  return (
    <div
      className={
        fullBleed
          ? "h-dvh overflow-hidden flex flex-col bg-background text-foreground"
          : "min-h-dvh flex flex-col bg-background text-foreground"
      }
    >
      <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-separator bg-surface/90 backdrop-blur-md px-3 xs:px-4 md:px-6 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {backTo ? (
            <Tooltip delay={400}>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label={backLabel}
                onPress={() => navigate(backTo)}
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
              <Tooltip.Content>
                <p>{backLabel}</p>
              </Tooltip.Content>
            </Tooltip>
          ) : null}

          <h1 className="text-base md:text-2xl font-semibold tracking-tight truncate m-0 leading-tight text-foreground">
            {title}
          </h1>

          {shouldShowNav ? (
            <div className="hidden md:flex items-center ms-2 shrink-0" data-plugin-nav="true">
              <Tabs
                selectedKey={activeNavKey}
                onSelectionChange={(key) => handleNavChange(String(key))}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="工作区切换">
                    <Tabs.Tab id="__boards__" className="px-3 text-xs whitespace-nowrap">
                      自由白板
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    {activePlugins.map((p) => (
                      <Tabs.Tab
                        key={p.id}
                        id={p.id}
                        className="px-3 text-xs whitespace-nowrap"
                      >
                        {p.navLabel}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    ))}
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>
          ) : null}

          {headerMeta ? (
            <div className="hidden xs:flex items-center gap-2 shrink-0">{headerMeta}</div>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {headerActions ? (
            <div
              className={
                hasUnifiedMobileActions
                  ? "hidden xs:flex items-center gap-2"
                  : "flex items-center gap-2"
              }
            >
              {headerActions}
            </div>
          ) : null}

          {/* <480px: single unified overflow menu keeping narrow headers spacious */}
          <div className="flex xs:hidden items-center gap-1">
            <Dropdown>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label="更多操作"
                data-app-mobile-menu="true"
                className="relative"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
                {hasPluginError ? (
                  <span
                    className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-danger"
                    aria-label="插件配置有误"
                  />
                ) : null}
              </Button>
              <Dropdown.Popover placement="bottom end" className="min-w-44">
                <Dropdown.Menu
                  onAction={(key) => {
                    const id = String(key);
                    if (id === "__settings__") {
                      setSettingsOpen(true);
                    } else if (id === "__theme__") {
                      handleToggleTheme();
                    } else if (id.startsWith("__nav__:")) {
                      handleNavChange(id.slice("__nav__:".length));
                    } else {
                      pageMobileItems.find((item) => item.id === id)?.onAction();
                    }
                  }}
                >
                  {shouldShowNav
                    ? [
                        <Dropdown.Item
                          key="__nav__:__boards__"
                          id="__nav__:__boards__"
                          textValue="自由白板"
                        >
                          <Label>
                            {activeNavKey === "__boards__" ? "✓ 自由白板" : "自由白板"}
                          </Label>
                        </Dropdown.Item>,
                        ...activePlugins.map((p) => (
                          <Dropdown.Item
                            key={`__nav__:${p.id}`}
                            id={`__nav__:${p.id}`}
                            textValue={p.navLabel || p.name}
                          >
                            <Label>
                              {activeNavKey === p.id ? `✓ ${p.navLabel}` : p.navLabel}
                            </Label>
                          </Dropdown.Item>
                        )),
                        <Separator key="__nav_sep__" />,
                      ]
                    : null}
                  {pageMobileItems.map((item) => (
                    <Dropdown.Item key={item.id} id={item.id} textValue={item.label}>
                      <Label>{item.label}</Label>
                    </Dropdown.Item>
                  ))}
                  {pageMobileItems.length > 0 ? <Separator /> : null}
                  <Dropdown.Item id="__settings__" textValue="工作台设置">
                    <span className="flex items-center gap-2">
                      <Settings className="size-4 text-muted" aria-hidden="true" />
                      <Label>{hasPluginError ? "工作台设置（插件异常）" : "工作台设置"}</Label>
                    </span>
                  </Dropdown.Item>
                  <Dropdown.Item id="__theme__" textValue={themeMenuLabel}>
                    <span className="flex items-center gap-2">
                      {resolved === "dark" ? (
                        <Sun className="size-4 text-muted" aria-hidden="true" />
                      ) : (
                        <Moon className="size-4 text-muted" aria-hidden="true" />
                      )}
                      <Label>{themeMenuLabel}</Label>
                    </span>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>

          {/* >=480px: direct Settings + Theme buttons */}
          <div className="hidden xs:flex items-center gap-2">
            {shouldShowNav ? (
              <div className="flex md:hidden items-center">
                <Tabs
                  selectedKey={activeNavKey}
                  onSelectionChange={(key) => handleNavChange(String(key))}
                >
                  <Tabs.ListContainer>
                    <Tabs.List aria-label="工作区切换">
                      <Tabs.Tab id="__boards__" className="px-2 text-xs whitespace-nowrap">
                        白板
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      {activePlugins.map((p) => (
                        <Tabs.Tab
                          key={p.id}
                          id={p.id}
                          className="px-2 text-xs whitespace-nowrap"
                        >
                          {p.navLabel}
                          <Tabs.Indicator />
                        </Tabs.Tab>
                      ))}
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>
            ) : null}

            <Tooltip delay={400}>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label="设置"
                onPress={() => setSettingsOpen(true)}
                className="relative"
              >
                <Settings className="size-4" aria-hidden="true" />
                {hasPluginError ? (
                  <span
                    className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-danger"
                    aria-label="插件配置有误"
                  />
                ) : null}
              </Button>
              <Tooltip.Content>
                <p>{hasPluginError ? "设置（插件配置有误）" : "设置"}</p>
              </Tooltip.Content>
            </Tooltip>

            <Tooltip delay={400}>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label={resolved === "dark" ? "切换到浅色模式" : "切换到深色模式"}
                onPress={handleToggleTheme}
              >
                {resolved === "dark" ? (
                  <Sun className="size-4" aria-hidden="true" />
                ) : (
                  <Moon className="size-4" aria-hidden="true" />
                )}
              </Button>
              <Tooltip.Content>
                <p>{themeMenuLabel}</p>
              </Tooltip.Content>
            </Tooltip>
          </div>
        </div>
      </header>

      <main
        className={
          fullBleed
            ? "flex-1 min-h-0 flex flex-col overflow-hidden"
            : "flex-1 w-full max-w-[1040px] mx-auto px-4 md:px-6 lg:px-8 py-6 md:py-8"
        }
      >
        {children}
      </main>

      <SettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
