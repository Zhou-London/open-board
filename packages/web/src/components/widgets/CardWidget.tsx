import { Chip, ScrollShadow, Separator } from "@heroui/react";
import type { CardWidget as CardWidgetType } from "@open-board/core";
import { RichMarkdown } from "@/components/RichMarkdown";

interface CardWidgetProps {
  widget: CardWidgetType;
  slug?: string;
  assetBaseUrl?: string;
}

export function CardWidget({ widget, slug, assetBaseUrl }: CardWidgetProps) {
  const { markdown, tags } = widget.data;

  return (
    <ScrollShadow className="flex-1 min-h-0 p-4 md:p-5 select-text">
      <div className="studio-reading-measure flex flex-col gap-4">
        <RichMarkdown markdown={markdown} slug={slug} assetBaseUrl={assetBaseUrl} />
        {tags && tags.length > 0 ? (
          <>
            <Separator />
            <div className="flex flex-wrap items-center gap-2">
              {tags.map((tag) => (
                <Chip key={tag} size="sm" variant="soft" color="default">
                  <Chip.Label>{tag}</Chip.Label>
                </Chip>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </ScrollShadow>
  );
}
