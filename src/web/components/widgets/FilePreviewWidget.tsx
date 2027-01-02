import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Chip, ScrollShadow, Skeleton, Spinner, Tooltip } from "@heroui/react";
import { Check, FileCode2, RefreshCw } from "lucide-react";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { FilePreviewWidgetData, FileReadResponse } from "../../../core/types";
import { formatMessage } from "../../lib/i18n";
import type { WidgetComponentProps } from "../../widgets/sdk";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("go", go);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("plaintext", plaintext);
hljs.registerLanguage("python", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("scss", scss);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);

function escapeHtml(raw: string): string {
  return raw.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function highlightCodeLines(content: string, language: string): string[] {
  const rawLines = content.split(/\r?\n/);
  const lang = hljs.getLanguage(language) ? language : "plaintext";
  return rawLines.map((line) => {
    if (!line) return " ";
    if (lang === "plaintext") return escapeHtml(line);
    try {
      return hljs.highlight(line, { language: lang, ignoreIllegals: true }).value;
    } catch {
      return escapeHtml(line);
    }
  });
}

export function FilePreviewWidget({ data, host }: WidgetComponentProps<FilePreviewWidgetData>) {
  const relPath = data?.relPath ?? "";
  const startLine = data?.startLine;
  const endLine = data?.endLine;
  const highlightLines = data?.highlightLines;

  const [file, setFile] = useState<FileReadResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    };
  }, []);

  const loadFile = useCallback(
    async (manual = false) => {
      if (!relPath) {
        setError(formatMessage(host.locale, "filePreview.missingPath"));
        setLoading(false);
        return;
      }
      if (manual) {
        setRefreshing(true);
        setJustRefreshed(false);
      } else {
        setLoading((prev) => prev || file === null);
      }
      setError(null);
      try {
        const fresh = await host.readFile(relPath, startLine, endLine);
        setFile(fresh);
        if (manual) {
          setJustRefreshed(true);
          if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = window.setTimeout(() => {
            setJustRefreshed(false);
            refreshTimerRef.current = null;
          }, 900);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : formatMessage(host.locale, "filePreview.readError"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [host, relPath, startLine, endLine],
  );

  useEffect(() => {
    void loadFile(false);
  }, [loadFile, host.fileSyncVersion]);

  const highlightedLines = useMemo(
    () => (file ? highlightCodeLines(file.content, file.language || "plaintext") : []),
    [file],
  );

  const effectiveStart = file?.startLine ?? startLine ?? 1;
  const rangeLabel = file
    ? file.startLine > 1 || file.endLine < file.totalLines
      ? `L${file.startLine}-${file.endLine} / ${file.totalLines}`
      : formatMessage(host.locale, "filePreview.linesCount", { count: file.totalLines })
    : "";

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 px-4 py-2 border-b border-separator bg-surface-secondary flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode2 className="size-4 text-muted shrink-0" aria-hidden="true" />
          <span className="font-mono text-xs text-foreground truncate" title={relPath}>
            {relPath}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {file?.language ? (
            <Chip size="sm" variant="soft" color="default">
              <Chip.Label className="font-mono text-xs">{file.language}</Chip.Label>
            </Chip>
          ) : null}
          {rangeLabel ? (
            <span className="hidden xs:inline font-mono text-xs text-muted tabular-nums">
              {rangeLabel}
            </span>
          ) : null}
          <Tooltip delay={250}>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label={formatMessage(host.locale, "filePreview.refreshLabel")}
              isDisabled={refreshing || loading}
              onPress={() => void loadFile(true)}
            >
              {refreshing ? (
                <Spinner size="sm" color="current" />
              ) : justRefreshed ? (
                <Check className="size-3.5 text-success" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden="true" />
              )}
            </Button>
            <Tooltip.Content placement="bottom">
              <p>{formatMessage(host.locale, "filePreview.refreshTooltip")}</p>
            </Tooltip.Content>
          </Tooltip>
        </div>
      </div>

      {loading && !file ? (
        <div className="flex-1 p-4 flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-4 w-3/4 rounded-md" />
          <Skeleton className="h-4 w-full rounded-md" />
          <Skeleton className="h-4 w-5/6 rounded-md" />
          <Skeleton className="h-4 w-2/3 rounded-md" />
          <Skeleton className="h-4 w-4/5 rounded-md" />
        </div>
      ) : error ? (
        <div className="p-4">
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content className="flex flex-col gap-3">
              <Alert.Title>{formatMessage(host.locale, "filePreview.readErrorTitle")}</Alert.Title>
              <Alert.Description className="text-xs">{error}</Alert.Description>
              <div>
                <Button size="sm" variant="secondary" onPress={() => void loadFile(true)}>
                  {formatMessage(host.locale, "filePreview.retryRead")}
                </Button>
              </div>
            </Alert.Content>
          </Alert>
        </div>
      ) : file ? (
        <ScrollShadow className="flex-1 min-h-0 select-text bg-surface">
          <div className="overflow-x-auto py-3">
            <table className="ob-code w-full border-collapse font-mono text-xs leading-relaxed">
              <tbody>
                {highlightedLines.map((htmlLine, idx) => {
                  const lineNum = effectiveStart + idx;
                  const isHighlighted =
                    Boolean(highlightLines) &&
                    lineNum >= highlightLines![0] &&
                    lineNum <= highlightLines![1];

                  return (
                    <tr
                      key={lineNum}
                      className={
                        isHighlighted ? "bg-accent-soft/60" : "hover:bg-surface-secondary/50"
                      }
                    >
                      <td
                        className={`select-none text-right align-top ps-3 pe-3 tabular-nums w-12 shrink-0 border-r border-separator/60 ${
                          isHighlighted
                            ? "text-accent font-medium border-l-2 border-l-accent"
                            : "text-muted"
                        }`}
                      >
                        {lineNum}
                      </td>
                      <td className="ps-4 pe-4 align-top whitespace-pre text-foreground">
                        <span dangerouslySetInnerHTML={{ __html: htmlLine }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {file.truncated ? (
            <div className="px-4 py-2 border-t border-separator bg-surface-secondary text-xs text-muted">
              {formatMessage(host.locale, "filePreview.truncated", { total: file.totalLines })}
            </div>
          ) : null}
        </ScrollShadow>
      ) : null}
    </div>
  );
}
