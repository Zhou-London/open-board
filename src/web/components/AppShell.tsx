import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Dropdown, Label, Separator, Tooltip } from "@heroui/react";
import { ArrowLeft, MoreHorizontal, Moon, Settings, Sun } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useOpenBoardSettings } from "../lib/settings";
import { useTheme } from "../lib/theme";
import { SettingsModal } from "./modals/SettingsModal";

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
  children: ReactNode;
}

export function AppShell({
  title,
  backTo,
  backLabel,
  headerMeta,
  headerActions,
  mobileOverflowItems,
  fullBleed = false,
  children,
}: AppShellProps) {
  const navigate = useNavigate();
  const { resolved } = useTheme();
  const { updateSettings } = useOpenBoardSettings();
  const { t } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const handleToggleTheme = () => {
    const nextTheme = resolved === "dark" ? "light" : "dark";
    void updateSettings({ theme: nextTheme }).catch(() => {
      // Theme already applied optimistically
    });
  };

  const resolvedBackLabel = backLabel ?? t("common.back");
  const themeMenuLabel = resolved === "dark" ? t("shell.lightMode") : t("shell.darkMode");
  const pageMobileItems = mobileOverflowItems ?? [];
  const hasUnifiedMobileActions = mobileOverflowItems !== undefined;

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
                aria-label={resolvedBackLabel}
                onPress={() => navigate(backTo)}
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
              <Tooltip.Content>
                <p>{resolvedBackLabel}</p>
              </Tooltip.Content>
            </Tooltip>
          ) : null}

          <h1 className="text-base md:text-2xl font-semibold tracking-tight truncate m-0 leading-tight text-foreground">
            {title}
          </h1>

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

          <div className="flex xs:hidden items-center gap-1">
            <Dropdown>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label={t("common.moreActions")}
                data-app-mobile-menu="true"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
              <Dropdown.Popover placement="bottom end" className="min-w-44">
                <Dropdown.Menu
                  onAction={(key) => {
                    const id = String(key);
                    if (id === "__settings__") {
                      setSettingsOpen(true);
                    } else if (id === "__theme__") {
                      handleToggleTheme();
                    } else {
                      pageMobileItems.find((item) => item.id === id)?.onAction();
                    }
                  }}
                >
                  {pageMobileItems.map((item) => (
                    <Dropdown.Item key={item.id} id={item.id} textValue={item.label}>
                      <Label>{item.label}</Label>
                    </Dropdown.Item>
                  ))}
                  {pageMobileItems.length > 0 ? <Separator /> : null}
                  <Dropdown.Item id="__settings__" textValue={t("shell.workspaceSettings")}>
                    <span className="flex items-center gap-2">
                      <Settings className="size-4 text-muted" aria-hidden="true" />
                      <Label>{t("shell.workspaceSettings")}</Label>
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

          <div className="hidden xs:flex items-center gap-2">
            <Tooltip delay={400}>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label={t("shell.settings")}
                data-testid="open-settings-btn"
                onPress={() => setSettingsOpen(true)}
              >
                <Settings className="size-4" aria-hidden="true" />
              </Button>
              <Tooltip.Content>
                <p>{t("shell.settings")}</p>
              </Tooltip.Content>
            </Tooltip>

            <Tooltip delay={400}>
              <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label={resolved === "dark" ? t("shell.switchToLight") : t("shell.switchToDark")}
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
