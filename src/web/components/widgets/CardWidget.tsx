import { Chip, ScrollShadow, Separator } from "@heroui/react";
import type { CardWidgetData } from "../../../core/types";
import type { WidgetComponentProps } from "../../widgets/sdk";
import { RichMarkdown } from "../RichMarkdown";

export function CardWidget({ data }: WidgetComponentProps<CardWidgetData>) {
  const markdown = typeof data?.markdown === "string" ? data.markdown : "";
  const tags = Array.isArray(data?.tags) ? data.tags : [];

  return (
    <ScrollShadow className="flex-1 min-h-0 p-4 md:p-5 select-text">
      <div className="studio-reading-measure flex flex-col gap-4">
        <RichMarkdown markdown={markdown} />
        {tags.length > 0 ? (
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
