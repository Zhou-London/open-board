import type { ComponentType } from "react";
import type { FileReadResponse } from "../../core/types";

export interface WidgetHost {
  boardId: string;
  widgetId: string;
  theme: "light" | "dark";
  locale: "zh" | "en";
  isFullscreen: boolean;
  fileSyncVersion: number;
  updateData: (patch: Record<string, unknown>) => void;
  readFile: (relPath: string, startLine?: number, endLine?: number) => Promise<FileReadResponse>;
  notify: (message: string, status?: "default" | "success" | "warning" | "danger") => void;
}

export interface WidgetComponentProps<TData = Record<string, unknown>> {
  data: TData;
  title: string;
  host: WidgetHost;
}

export type WidgetComponent<TData = Record<string, unknown>> = ComponentType<
  WidgetComponentProps<TData>
>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WidgetComponentMap = Record<string, WidgetComponent<any>>;
