import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  EmptyState,
  Modal,
  ScrollShadow,
  Skeleton,
  Spinner,
  Surface,
  Tabs,
  toast,
} from "@heroui/react";
import { BookmarkPlus, Code2, Trash2 } from "lucide-react";
import type { WidgetDefinition, WidgetManifest } from "../../../core/types";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";

interface WidgetLibraryModalProps {
  isOpen: boolean;
  boardId?: string;
  boardLocalWidgets?: WidgetManifest[];
  onClose: () => void;
  onPromoteRequest?: (manifest: WidgetManifest) => void;
  onChanged?: () => void;
}

export function WidgetLibraryModal({
  isOpen,
  boardId,
  boardLocalWidgets,
  onClose,
  onPromoteRequest,
  onChanged,
}: WidgetLibraryModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"library" | "board">("library");
  const [libraryWidgets, setLibraryWidgets] = useState<WidgetManifest[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<WidgetDefinition | null>(null);
  const [inspectLoadingType, setInspectLoadingType] = useState<string | null>(null);
  const [confirmDeleteType, setConfirmDeleteType] = useState<string | null>(null);
  const [deletingType, setDeletingType] = useState<string | null>(null);
  const bodyAnchorRef = useRef<HTMLDivElement | null>(null);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getLibraryWidgets();
      setLibraryWidgets(res.widgets);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("library.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!isOpen) return;
    setInspecting(null);
    setConfirmDeleteType(null);
    void loadLibrary();
  }, [isOpen, loadLibrary]);

  const handleInspect = async (item: WidgetManifest) => {
    if (inspectLoadingType) return;
    if (inspecting?.type === item.type && inspecting.scope === item.scope) {
      setInspecting(null);
      return;
    }
    setInspectLoadingType(item.type);
    try {
      const res =
        item.scope === "board" && boardId
          ? await api.getBoardWidgetDefinition(boardId, item.type)
          : await api.getLibraryWidgetDefinition(item.type);
      setInspecting(res.widget);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : t("library.sourceError"));
    } finally {
      setInspectLoadingType(null);
    }
  };

  const handleDelete = async (item: WidgetManifest) => {
    if (deletingType) return;
    if (confirmDeleteType !== `${item.scope}:${item.type}`) {
      setConfirmDeleteType(`${item.scope}:${item.type}`);
      return;
    }
    setDeletingType(item.type);
    try {
      if (item.scope === "board" && boardId) {
        await api.deleteBoardWidgetDefinition(boardId, item.type);
      } else {
        await api.deleteLibraryWidget(item.type);
      }
      setConfirmDeleteType(null);
      if (inspecting?.type === item.type) setInspecting(null);
      toast.success(t("library.deleted", { name: item.name }));
      await loadLibrary();
      onChanged?.();
      bodyAnchorRef.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : t("library.deleteError"));
    } finally {
      setDeletingType(null);
    }
  };

  const showTabs = Boolean(boardId && boardLocalWidgets);
  const items = tab === "board" && boardLocalWidgets ? boardLocalWidgets : libraryWidgets;

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      variant="blur"
    >
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading className="text-2xl font-semibold">{t("library.title")}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-4 pt-2">
            <div ref={bodyAnchorRef} className="contents">
            {showTabs ? (
              <Tabs
                selectedKey={tab}
                onSelectionChange={(key) => {
                  setTab(String(key) === "board" ? "board" : "library");
                  setInspecting(null);
                  setConfirmDeleteType(null);
                }}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label={t("library.tabsLabel")}>
                    <Tabs.Tab id="library" className="px-3 whitespace-nowrap">
                      {t("library.tabGlobal", { count: libraryWidgets.length })}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="board" className="px-3 whitespace-nowrap">
                      {t("library.tabBoard", { count: boardLocalWidgets?.length ?? 0 })}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            ) : null}

            {error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content className="flex flex-col gap-3">
                  <Alert.Description className="text-xs">{error}</Alert.Description>
                  <div>
                    <Button size="sm" variant="secondary" onPress={() => void loadLibrary()}>
                      {t("common.retry")}
                    </Button>
                  </div>
                </Alert.Content>
              </Alert>
            ) : null}

            {loading && tab === "library" ? (
              <div className="flex flex-col gap-3" aria-busy="true">
                <Skeleton className="h-20 w-full rounded-2xl" />
                <Skeleton className="h-20 w-full rounded-2xl" />
              </div>
            ) : items.length === 0 ? (
              <EmptyState className="py-8 text-center">
                <p className="text-sm text-muted m-0">
                  {tab === "board" ? t("library.emptyBoard") : t("library.emptyGlobal")}
                </p>
              </EmptyState>
            ) : (
              <ScrollShadow className="max-h-96">
                <div className="flex flex-col gap-3">
                  {items.map((item) => {
                    const deleteKey = `${item.scope}:${item.type}`;
                    const isConfirming = confirmDeleteType === deleteKey;
                    const isDeleting = deletingType === item.type;
                    const isInspecting =
                      inspecting?.type === item.type && inspecting.scope === item.scope;

                    return (
                      <Surface
                        key={deleteKey}
                        variant="secondary"
                        className="rounded-2xl p-4 flex flex-col gap-3"
                      >
                        <div className="flex flex-col xs:flex-row xs:items-start justify-between gap-3">
                          <div className="flex flex-col gap-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-foreground break-words">
                                {item.name}
                              </span>
                              <Chip size="sm" variant="soft" color="default">
                                <Chip.Label className="font-mono text-xs">{item.type}</Chip.Label>
                              </Chip>
                              <Chip size="sm" variant="soft" color="default">
                                <Chip.Label className="font-mono text-xs tabular-nums">
                                  v{item.version}
                                </Chip.Label>
                              </Chip>
                            </div>
                            <p className="text-xs text-muted m-0 break-words">{item.description}</p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            {item.scope === "board" && onPromoteRequest ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onPress={() => onPromoteRequest(item)}
                              >
                                <BookmarkPlus className="size-3.5" aria-hidden="true" />
                                <span>{t("library.saveToLibrary")}</span>
                              </Button>
                            ) : null}

                            <Button
                              size="sm"
                              variant="ghost"
                              onPress={() => void handleInspect(item)}
                            >
                              {inspectLoadingType === item.type ? (
                                <Spinner size="sm" color="current" />
                              ) : (
                                <Code2 className="size-3.5" aria-hidden="true" />
                              )}
                              <span>{isInspecting ? t("common.hideSource") : t("common.source")}</span>
                            </Button>

                            <Button
                              size="sm"
                              variant={isConfirming ? "danger" : "ghost"}
                              isPending={isDeleting}
                              onPress={() => void handleDelete(item)}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              <span>{isConfirming ? t("common.confirmDelete") : t("common.delete")}</span>
                            </Button>
                          </div>
                        </div>

                        {isInspecting && inspecting?.code ? (
                          <pre className="m-0 p-3 rounded-xl bg-surface border border-separator font-mono text-xs overflow-x-auto max-h-60 text-foreground">
                            {inspecting.code}
                          </pre>
                        ) : null}
                      </Surface>
                    );
                  })}
                </div>
              </ScrollShadow>
            )}
            </div>
          </Modal.Body>

          <Modal.Footer>
            <Button variant="primary" onPress={onClose}>
              {t("common.close")}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
