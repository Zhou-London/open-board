import * as React from "react";
import * as ReactDOM from "react-dom";
import * as ReactJSXRuntime from "react/jsx-runtime";
import * as ReactRouterDOM from "react-router-dom";
import * as HeroUI from "@heroui/react";
import { AppShell } from "@/components/AppShell";
import { RichMarkdown } from "@/components/RichMarkdown";
import { SketchWidget } from "@/components/widgets/SketchWidget";
import { ApiError, api, requestJson } from "@/lib/api";
import {
  renderInkGroupToPngDataUrl,
  renderSketchToPngDataUrl,
  useIsDesktopBoard,
} from "@/lib/media";
import { useStudioSettings } from "@/lib/settings";
import { useTheme } from "@/lib/theme";
import { useStudioSocket } from "@/lib/ws";
import { BoardPage } from "@/pages/BoardPage";

export interface OpenBoardHostGlobal {
  version: number;
  React: typeof React;
  ReactJSXRuntime: typeof ReactJSXRuntime;
  ReactDOM: typeof ReactDOM;
  ReactRouterDOM: typeof ReactRouterDOM;
  HeroUI: typeof HeroUI;
  host: {
    AppShell: typeof AppShell;
    BoardPage: typeof BoardPage;
    RichMarkdown: typeof RichMarkdown;
    SketchWidget: typeof SketchWidget;
    api: typeof api;
    requestJson: typeof requestJson;
    ApiError: typeof ApiError;
    renderInkGroupToPngDataUrl: typeof renderInkGroupToPngDataUrl;
    renderSketchToPngDataUrl: typeof renderSketchToPngDataUrl;
    useIsDesktopBoard: typeof useIsDesktopBoard;
    useStudioSettings: typeof useStudioSettings;
    useTheme: typeof useTheme;
    useStudioSocket: typeof useStudioSocket;
  };
}

declare global {
  interface Window {
    __OPEN_BOARD_HOST__?: OpenBoardHostGlobal;
  }
}

/**
 * Exposes shared React, HeroUI, Router, and Open Board UI primitives so external
 * runtime-loaded ESM plugins share a single React/HeroUI instance with zero duplication.
 */
export function initOpenBoardHostSdk(): void {
  if (typeof window === "undefined") return;
  window.__OPEN_BOARD_HOST__ = {
    version: 1,
    React,
    ReactJSXRuntime,
    ReactDOM,
    ReactRouterDOM,
    HeroUI,
    host: {
      AppShell,
      BoardPage,
      RichMarkdown,
      SketchWidget,
      api,
      requestJson,
      ApiError,
      renderInkGroupToPngDataUrl,
      renderSketchToPngDataUrl,
      useIsDesktopBoard,
      useStudioSettings,
      useTheme,
      useStudioSocket,
    },
  };
}
