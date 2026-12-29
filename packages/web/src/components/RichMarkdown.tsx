import {
  Children,
  isValidElement,
  useMemo,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeKatex from "rehype-katex";
import { Bookmark, Info, Lightbulb, OctagonAlert, TriangleAlert } from "lucide-react";

interface RichMarkdownProps {
  markdown: string;
  slug?: string;
  assetBaseUrl?: string;
  className?: string;
  inline?: boolean;
}

type CalloutKind = "NOTE" | "TIP" | "WARNING" | "CAUTION" | "IMPORTANT";

interface CalloutMeta {
  variant: "note" | "tip" | "warning" | "caution" | "important";
  defaultTitle: string;
  Icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}

const CALLOUT_CONFIG: Record<CalloutKind, CalloutMeta> = {
  NOTE: { variant: "note", defaultTitle: "说明", Icon: Info },
  IMPORTANT: { variant: "important", defaultTitle: "重点", Icon: Bookmark },
  TIP: { variant: "tip", defaultTitle: "提示", Icon: Lightbulb },
  WARNING: { variant: "warning", defaultTitle: "注意", Icon: TriangleAlert },
  CAUTION: { variant: "caution", defaultTitle: "警示", Icon: OctagonAlert },
};

const CALLOUT_PREFIX_RE = /^\[!(NOTE|TIP|WARNING|CAUTION|IMPORTANT)\]([ \t]*)/i;

const STUDIO_SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "mark", "u"],
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      ["className", "language-math", "math-inline", "math-display"],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", "math", "math-inline"],
    ],
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      ["className", "math", "math-display"],
    ],
  },
};

const REMARK_PLUGINS = [remarkGfm, remarkMath];
// Order matters: parse raw HTML (parse5) -> sanitize against XSS -> render KaTeX
const REHYPE_PLUGINS: ComponentProps<typeof Markdown>["rehypePlugins"] = [
  rehypeRaw,
  [rehypeSanitize, STUDIO_SANITIZE_SCHEMA],
  rehypeKatex,
];

function resolveImageSrc(src: string | undefined, slug?: string, assetBaseUrl?: string): string {
  if (!src) return "";
  if (
    src.startsWith("http://") ||
    src.startsWith("https://") ||
    src.startsWith("data:") ||
    src.startsWith("/")
  ) {
    return src;
  }
  const cleaned = src.replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
  const assetRel = cleaned.startsWith("assets/") ? cleaned.slice("assets/".length) : cleaned;
  if (assetBaseUrl) {
    const base = assetBaseUrl.endsWith("/") ? assetBaseUrl : `${assetBaseUrl}/`;
    return `${base}${assetRel}`;
  }
  void slug;
  return src;
}

function hasNonEmptyNodes(nodes: ReactNode[]): boolean {
  return nodes.some((node) => {
    if (typeof node === "string") return node.trim().length > 0;
    return node !== null && node !== undefined && node !== false;
  });
}

function parseObsidianCallout(children: ReactNode): {
  kind: CalloutKind;
  customTitle: ReactNode[];
  firstBodyNodes: ReactNode[];
  restBlocks: ReactNode[];
} | null {
  const blockNodes = Children.toArray(children);
  const firstIdx = blockNodes.findIndex(
    (node) => !(typeof node === "string" && node.trim() === ""),
  );
  if (firstIdx === -1) return null;

  const firstBlock = blockNodes[firstIdx];
  if (!isValidElement<{ children?: ReactNode }>(firstBlock) || firstBlock.type !== "p") {
    return null;
  }

  const pChildren = Children.toArray(firstBlock.props.children);
  if (pChildren.length === 0 || typeof pChildren[0] !== "string") {
    return null;
  }

  const match = pChildren[0].match(CALLOUT_PREFIX_RE);
  if (!match) return null;

  const kind = match[1].toUpperCase() as CalloutKind;
  const remainderFirst = pChildren[0].slice(match[0].length);
  const items: ReactNode[] = [
    ...(remainderFirst.length > 0 ? [remainderFirst] : []),
    ...pChildren.slice(1),
  ];

  const customTitle: ReactNode[] = [];
  const firstBodyNodes: ReactNode[] = [];
  let splitDone = false;

  for (const item of items) {
    if (splitDone) {
      firstBodyNodes.push(item);
      continue;
    }

    if (typeof item === "string") {
      const nlIdx = item.indexOf("\n");
      if (nlIdx !== -1) {
        const before = item.slice(0, nlIdx).trimEnd();
        const after = item.slice(nlIdx + 1).replace(/^\n+/, "");
        if (before.length > 0) customTitle.push(before);
        if (after.length > 0) firstBodyNodes.push(after);
        splitDone = true;
      } else {
        customTitle.push(item);
      }
    } else if (isValidElement(item) && item.type === "br") {
      splitDone = true;
    } else {
      customTitle.push(item);
    }
  }

  const restBlocks = blockNodes
    .slice(firstIdx + 1)
    .filter((node) => !(typeof node === "string" && node.trim() === ""));

  return {
    kind,
    customTitle,
    firstBodyNodes,
    restBlocks,
  };
}

/**
 * Normalizes LaTeX delimiters (\(...\) -> $...$, \[...\] -> $$...$$) and fixes CommonMark
 * CJK punctuation flanking around **bold** spans strictly outside fenced/inline code blocks.
 */
export function normalizeRichMarkdown(raw: string): string {
  if (!raw) return "";
  const codeSegments = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return codeSegments
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      let out = segment;
      out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => `\n$$\n${expr.trim()}\n$$\n`);
      out = out.replace(/\\\((.+?)\\\)/g, (_m, expr: string) => `$${expr.trim()}$`);
      // Expand single-line standalone $$...$$ paragraphs onto multiline display blocks for remark-math v6
      out = out.replace(
        /^[ \t]*\$\$([^\n$]+?)\$\$[ \t]*$/gm,
        (_m, expr: string) => `\n$$\n${expr.trim()}\n$$\n`,
      );

      // Mask math blocks with punctuation-bounded placeholders so **bold** wrapping $...$
      // is seen intact and CommonMark flanking spaces are applied whenever $ or CJK punct touches **
      const maskedMath: string[] = [];
      out = out.replace(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g, (match) => {
        const idx = maskedMath.length;
        maskedMath.push(match);
        return `!MATH${idx}!`;
      });

      out = out.replace(
        /\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*/g,
        (full: string, inner: string, offset: number, source: string) => {
          const trimmed = inner.trim();
          if (!trimmed) return full;
          const before = offset > 0 ? source[offset - 1] : "";
          const after = offset + full.length < source.length ? source[offset + full.length] : "";
          const startsPunct = /^[\p{P}\p{S}]/u.test(trimmed);
          const endsPunct = /[\p{P}\p{S}]$/u.test(trimmed);
          const pre = startsPunct && before && !/[\s\p{P}]/u.test(before) ? " " : "";
          const post = endsPunct && after && !/[\s\p{P}]/u.test(after) ? " " : "";
          return `${pre}**${trimmed}**${post}`;
        },
      );

      return out.replace(/!MATH(\d+)!/g, (_m, idxStr: string) => maskedMath[Number(idxStr)] ?? "");
    })
    .join("");
}

export function RichMarkdown({ markdown, slug, assetBaseUrl, className, inline = false }: RichMarkdownProps) {
  const normalized = useMemo(() => normalizeRichMarkdown(markdown), [markdown]);

  if (inline) {
    return (
      <span className={className ? `studio-prose inline ${className}` : "studio-prose inline"}>
        <Markdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          components={{
            p: ({ children }) => <span>{children}</span>,
            a: ({ href, children, ...rest }) => (
              <a
                {...rest}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--accent)] underline underline-offset-4"
              >
                {children}
              </a>
            ),
          }}
        >
          {normalized}
        </Markdown>
      </span>
    );
  }

  return (
    <div className={className ? `studio-prose ${className}` : "studio-prose"}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={{
          blockquote: ({ children, ...rest }) => {
            const callout = parseObsidianCallout(children);
            if (!callout) {
              return <blockquote {...rest}>{children}</blockquote>;
            }
            const meta = CALLOUT_CONFIG[callout.kind];
            const { Icon } = meta;
            const hasCustomTitle = hasNonEmptyNodes(callout.customTitle);
            const hasFirstBody = hasNonEmptyNodes(callout.firstBodyNodes);
            const hasBody = hasFirstBody || callout.restBlocks.length > 0;
            return (
              <aside
                className={`studio-callout studio-callout-${meta.variant}`}
                data-callout={meta.variant}
              >
                <div className="studio-callout-title">
                  <Icon className="studio-callout-icon" aria-hidden />
                  <span>{hasCustomTitle ? callout.customTitle : meta.defaultTitle}</span>
                </div>
                {hasBody ? (
                  <div className="studio-callout-body">
                    {hasFirstBody ? <p>{callout.firstBodyNodes}</p> : null}
                    {callout.restBlocks}
                  </div>
                ) : null}
              </aside>
            );
          },
          table: ({ children, ...rest }) => (
            <div className="studio-table-wrap">
              <table {...rest}>{children}</table>
            </div>
          ),
          img: ({ src, alt, ...rest }) => (
            <img
              {...rest}
              src={resolveImageSrc(src, slug, assetBaseUrl)}
              alt={alt ?? "学习草图"}
              loading="lazy"
            />
          ),
          a: ({ href, children, ...rest }) => (
            <a
              {...rest}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--accent)] underline underline-offset-4"
            >
              {children}
            </a>
          ),
        }}
      >
        {normalized}
      </Markdown>
    </div>
  );
}
