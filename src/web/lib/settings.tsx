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
  LocalePreference,
  OpenBoardSettings,
  PermissionMode,
} from "../../core/types";
import { api } from "./api";
import { resolveLocale } from "./i18n";
import { useTheme } from "./theme";

const STORAGE_KEY = "open-board-settings";
const FONT_SIZE_STORAGE_KEY = "open-board-font-size";
const FONT_FAMILY_STORAGE_KEY = "open-board-font-family";
const LOCALE_STORAGE_KEY = "open-board-locale";

export const DEFAULT_SETTINGS: OpenBoardSettings = {
  autoObserveOnPenIdle: true,
  penIdleDelayMs: 3000,
  penOnly: false,
  theme: "system",
  locale: "system",
  fontSize: "md",
  fontFamily: "noto-sans",
  defaultAgentId: null,
  defaultPermissionMode: "auto",
};

function isValidLocale(val: unknown): val is LocalePreference {
  return val === "system" || val === "zh" || val === "en";
}

function isValidFontSize(val: unknown): val is FontSizePreference {
  return val === "sm" || val === "md" || val === "lg" || val === "xl";
}

function isValidFontFamily(val: unknown): val is FontFamilyPreference {
  return val === "noto-sans" || val === "system" || val === "wenkai";
}

function applyDocumentAttributes(
  fontSize: FontSizePreference,
  fontFamily: FontFamilyPreference,
  locale: LocalePreference,
): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-font-size", fontSize);
  document.documentElement.setAttribute("data-font-family", fontFamily);
  document.documentElement.lang = resolveLocale(locale) === "zh" ? "zh-CN" : "en";
}

function readCachedSettings(): OpenBoardSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<OpenBoardSettings>) : {};
    const mirroredSize = localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    const mirroredFamily = localStorage.getItem(FONT_FAMILY_STORAGE_KEY);
    const mirroredLocale = localStorage.getItem(LOCALE_STORAGE_KEY);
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
      locale: isValidLocale(parsed.locale)
        ? parsed.locale
        : isValidLocale(mirroredLocale)
          ? mirroredLocale
          : DEFAULT_SETTINGS.locale,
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
    localStorage.setItem(LOCALE_STORAGE_KEY, next.locale);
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
    applyDocumentAttributes(settings.fontSize, settings.fontFamily, settings.locale);
  }, [settings.fontSize, settings.fontFamily, settings.locale]);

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
          applyDocumentAttributes(
            serverSettings.fontSize,
            serverSettings.fontFamily,
            serverSettings.locale,
          );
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
      applyDocumentAttributes(optimistic.fontSize, optimistic.fontFamily, optimistic.locale);
      setSaving(true);
      try {
        const saved = await api.updateSettings(patch);
        setSettings(saved);
        cacheSettings(saved);
        if (saved.theme) setPreference(saved.theme);
        applyDocumentAttributes(saved.fontSize, saved.fontFamily, saved.locale);
        return saved;
      } catch (err) {
        setSettings(prev);
        cacheSettings(prev);
        setPreference(prev.theme);
        applyDocumentAttributes(prev.fontSize, prev.fontFamily, prev.locale);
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

export function useOpenBoardSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useOpenBoardSettings must be used within SettingsProvider");
  return ctx;
}
