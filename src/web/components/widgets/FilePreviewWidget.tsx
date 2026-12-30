import { useMemo, useState } from "react";
import { Button, Chip, ScrollShadow, Spinner, Tooltip } from "@heroui/react";
import { FileCode2, RefreshCw } from "lucide-react";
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
import type { FilePreviewWidget as FilePreviewWidgetType } from "../../../core/types";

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

interface FilePreviewWidgetProps {
  widget: FilePreviewWidgetType;
  onRefresh?: () => Promise<void>;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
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

export function FilePreviewWidget({ widget, onRefresh }: FilePreviewWidgetProps) {
  const { relPath, language, content, totalLines, startLine = 1, endLine, highlightLines, truncated } =
    widget.data;
  const [refreshing, setRefreshing] = useState(false);

  const highlightedLines = useMemo(
    () => highlightCodeLines(content, language || "plaintext"),
    [content, language],
  );

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const rangeLabel =
    endLine && (startLine > 1 || endLine < totalLines)
      ? `L${startLine}-${endLine} / ${totalLines}`
      : `${totalLines} 行`;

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
          <Chip size="sm" variant="soft" color="default">
            <Chip.Label className="font-mono text-xs">{language || "text"}</Chip.Label>
          </Chip>
          <span className="hidden xs:inline font-mono text-xs text-muted tabular-nums">
            {rangeLabel}
          </span>
          {onRefresh ? (
            <Tooltip delay={400}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="刷新文件内容"
                isDisabled={refreshing}
                onPress={() => void handleRefresh()}
              >
                {refreshing ? (
                  <Spinner size="sm" color="current" />
                ) : (
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                )}
              </Button>
              <Tooltip.Content>
                <p>刷新文件</p>
              </Tooltip.Content>
            </Tooltip>
          ) : null}
        </div>
      </div>

      <ScrollShadow className="flex-1 min-h-0 select-text bg-surface">
        <div className="overflow-x-auto py-3">
          <table className="ob-code w-full border-collapse font-mono text-xs leading-relaxed">
            <tbody>
              {highlightedLines.map((htmlLine, idx) => {
                const lineNum = startLine + idx;
                const isHighlighted =
                  Boolean(highlightLines) &&
                  lineNum >= highlightLines![0] &&
                  lineNum <= highlightLines![1];

                return (
                  <tr
                    key={lineNum}
                    className={
                      isHighlighted
                        ? "bg-accent-soft/60"
                        : "hover:bg-surface-secondary/50"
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

        {truncated ? (
          <div className="px-4 py-2 border-t border-separator bg-surface-secondary text-xs text-muted">
            文件内容较长，已截断显示（总计 {totalLines} 行）。
          </div>
        ) : null}
      </ScrollShadow>
    </div>
  );
}
