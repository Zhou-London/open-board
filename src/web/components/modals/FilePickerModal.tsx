import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  EmptyState,
  Modal,
  ScrollShadow,
  Skeleton,
  Spinner,
} from "@heroui/react";
import { ChevronLeft, FileCode2, Folder } from "lucide-react";
import type { FileListResponse, FileTreeEntry } from "../../../core/types";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";

interface FilePickerModalProps {
  isOpen: boolean;
  boardId: string;
  onClose: () => void;
  onPickFile: (relPath: string) => Promise<void>;
}

export function FilePickerModal({
  isOpen,
  boardId,
  onClose,
  onPickFile,
}: FilePickerModalProps) {
  const { t } = useI18n();
  const [currentDir, setCurrentDir] = useState("");
  const [listing, setListing] = useState<FileListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [pickingPath, setPickingPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDir = useCallback(
    async (dir: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listBoardFiles(boardId, dir);
        setListing(res);
        setCurrentDir(res.dir);
      } catch (err) {
        setError(err instanceof Error ? err.message : t("filePicker.loadError"));
      } finally {
        setLoading(false);
      }
    },
    [boardId, t],
  );

  useEffect(() => {
    if (isOpen) void loadDir("");
  }, [isOpen, loadDir]);

  const handleUp = () => {
    if (!currentDir) return;
    const parts = currentDir.split("/").filter(Boolean);
    parts.pop();
    void loadDir(parts.join("/"));
  };

  const handleEntryClick = async (entry: FileTreeEntry) => {
    if (entry.kind === "directory") {
      void loadDir(entry.relPath);
      return;
    }
    setPickingPath(entry.relPath);
    setError(null);
    try {
      await onPickFile(entry.relPath);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("filePicker.openError"));
    } finally {
      setPickingPath(null);
    }
  };

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      variant="blur"
    >
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading className="text-2xl font-semibold">{t("filePicker.title")}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-4 pt-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {currentDir ? (
                  <Button
                    isIconOnly
                    size="sm"
                    variant="secondary"
                    aria-label={t("filePicker.upDir")}
                    onPress={handleUp}
                  >
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
                <span className="font-mono text-xs text-muted truncate">
                  {listing?.cwd
                    ? `${listing.cwd}${currentDir ? `/${currentDir}` : ""}`
                    : t("filePicker.workspace")}
                </span>
              </div>
            </div>

            {error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}

            {loading ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            ) : !listing || listing.entries.length === 0 ? (
              <EmptyState className="py-8 text-center">
                <p className="text-sm text-muted m-0">{t("filePicker.empty")}</p>
              </EmptyState>
            ) : (
              <ScrollShadow className="max-h-80">
                <div className="flex flex-col gap-1">
                  {listing.entries.map((entry) => {
                    const isPicking = pickingPath === entry.relPath;
                    return (
                      <Button
                        key={entry.relPath}
                        variant="ghost"
                        fullWidth
                        isDisabled={pickingPath !== null}
                        onPress={() => void handleEntryClick(entry)}
                        className="justify-between px-3 h-10"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {isPicking ? (
                            <Spinner size="sm" color="accent" />
                          ) : entry.kind === "directory" ? (
                            <Folder className="size-4 text-accent shrink-0" aria-hidden="true" />
                          ) : (
                            <FileCode2 className="size-4 text-muted shrink-0" aria-hidden="true" />
                          )}
                          <span className="font-mono text-sm truncate text-foreground">
                            {entry.name}
                          </span>
                        </span>
                        {entry.kind === "file" && entry.language ? (
                          <Chip size="sm" variant="soft" color="default" className="shrink-0">
                            <Chip.Label className="font-mono text-xs">{entry.language}</Chip.Label>
                          </Chip>
                        ) : null}
                      </Button>
                    );
                  })}
                </div>
              </ScrollShadow>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button variant="ghost" onPress={onClose}>
              {t("common.close")}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
