import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  FontFamilyPreference,
  FontSizePreference,
  OpenBoardSettings,
  PermissionMode,
} from "../../core/types";
import { api } from "./api";
import { useTheme } from "./theme";

const STORAGE_KEY = "open-board-settings";
const FONT_SIZE_STORAGE_KEY = "open-board-font-size";
const FONT_FAMILY_STORAGE_KEY = "open-board-font-family";

export const DEFAULT_SETTINGS: OpenBoardSettings = {
  autoObserveOnPenIdle: true,
  penIdleDelayMs: 3000,
  penOnly: false,
  theme: "system",
  fontSize: "md",
  fontFamily: "noto-sans",
  defaultAgentId: null,
  defaultPermissionMode: "auto",
};

function isValidFontSize(val: unknown): val is FontSizePreference {
  return val === "sm" || val === "md" || val === "lg" || val === "xl";
}

function isValidFontFamily(val: unknown): val is FontFamilyPreference {
  return val === "noto-sans" || val === "system" || val === "wenkai";
}

function applyTypographyAttributes(
  fontSize: FontSizePreference,
  fontFamily: FontFamilyPreference,
): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-font-size", fontSize);
  document.documentElement.setAttribute("data-font-family", fontFamily);
}

function readCachedSettings(): OpenBoardSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<OpenBoardSettings>) : {};
    const mirroredSize = localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    const mirroredFamily = localStorage.getItem(FONT_FAMILY_STORAGE_KEY);
    const defaultPermissionMode: PermissionMode =
      parsed.defaultPermissionMode === "ask" || parsed.defaultPermissionMode === "auto"
        ? parsed.defaultPermissionMode
        : DEFAULT_SETTINGS.defaultPermissionMode;
    return {
      autoObserveOnPenIdle:
        typeof parsed.autoObserveOnPenIdle === "boolean"
          ? parsed.autoObserveOnPenIdle
          : DEFAULT_SETTINGS.autoObserveOnPenIdle,
      penIdleDelayMs:
        typeof parsed.penIdleDelayMs === "number" && parsed.penIdleDelayMs >= 1000
          ? parsed.penIdleDelayMs
          : DEFAULT_SETTINGS.penIdleDelayMs,
      penOnly:
        typeof parsed.penOnly === "boolean" ? parsed.penOnly : DEFAULT_SETTINGS.penOnly,
      theme:
        parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system"
          ? parsed.theme
          : DEFAULT_SETTINGS.theme,
      fontSize: isValidFontSize(parsed.fontSize)
        ? parsed.fontSize
        : isValidFontSize(mirroredSize)
          ? mirroredSize
          : DEFAULT_SETTINGS.fontSize,
      fontFamily: isValidFontFamily(parsed.fontFamily)
        ? parsed.fontFamily
        : isValidFontFamily(mirroredFamily)
          ? mirroredFamily
          : DEFAULT_SETTINGS.fontFamily,
      defaultAgentId:
        typeof parsed.defaultAgentId === "string" && parsed.defaultAgentId.trim()
          ? parsed.defaultAgentId.trim()
          : DEFAULT_SETTINGS.defaultAgentId,
      defaultPermissionMode,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function cacheSettings(next: OpenBoardSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    localStorage.setItem(FONT_SIZE_STORAGE_KEY, next.fontSize);
    localStorage.setItem(FONT_FAMILY_STORAGE_KEY, next.fontFamily);
  } catch {
    // ignore storage errors
  }
}

interface SettingsContextValue {
  settings: OpenBoardSettings;
  loaded: boolean;
  saving: boolean;
  updateSettings: (patch: Partial<OpenBoardSettings>) => Promise<OpenBoardSettings>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { setPreference } = useTheme();
  const [settings, setSettings] = useState<OpenBoardSettings>(readCachedSettings);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useLayoutEffect(() => {
    applyTypographyAttributes(settings.fontSize, settings.fontFamily);
  }, [settings.fontSize, settings.fontFamily]);

  useEffect(() => {
    let active = true;
    void api
      .getSettings()
      .catch(() => null)
      .then((serverSettings) => {
        if (!active) return;
        if (serverSettings) {
          setSettings(serverSettings);
          cacheSettings(serverSettings);
          setPreference(serverSettings.theme);
          applyTypographyAttributes(serverSettings.fontSize, serverSettings.fontFamily);
        }
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [setPreference]);

  const updateSettings = useCallback(
    async (patch: Partial<OpenBoardSettings>): Promise<OpenBoardSettings> => {
      const prev = settings;
      const optimistic: OpenBoardSettings = { ...prev, ...patch };
      setSettings(optimistic);
      cacheSettings(optimistic);
      if (patch.theme) setPreference(patch.theme);
      applyTypographyAttributes(optimistic.fontSize, optimistic.fontFamily);
      setSaving(true);
      try {
        const saved = await api.updateSettings(patch);
        setSettings(saved);
        cacheSettings(saved);
        if (saved.theme) setPreference(saved.theme);
        applyTypographyAttributes(saved.fontSize, saved.fontFamily);
        return saved;
      } catch (err) {
        setSettings(prev);
        cacheSettings(prev);
        setPreference(prev.theme);
        applyTypographyAttributes(prev.fontSize, prev.fontFamily);
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [settings, setPreference],
  );

  const value = useMemo(
    () => ({
      settings,
      loaded,
      saving,
      updateSettings,
    }),
    [settings, loaded, saving, updateSettings],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useStudioSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useStudioSettings must be used within SettingsProvider");
  return ctx;
}

export const useOpenBoardSettings = useStudioSettings;
