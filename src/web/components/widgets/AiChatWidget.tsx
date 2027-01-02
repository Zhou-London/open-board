import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Chip,
  Disclosure,
  FieldError,
  Label,
  ScrollShadow,
  Spinner,
  Surface,
  TextArea,
  TextField,
  Tooltip,
} from "@heroui/react";
import {
  ArrowDown,
  Blocks,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  FileText,
  ListChecks,
  Mic,
  Pencil,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Square,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { parseToolName } from "../../../core/tool-names";
import type {
  AiChatWidget as AiChatWidgetType,
  ChatMessage,
  PermissionMode,
  ToolEventSummary,
} from "../../../core/types";
import { getLocalizedToolLabel, useI18n } from "../../lib/i18n";
import { formatDurationMs } from "../../lib/labels";
import { RichMarkdown } from "../RichMarkdown";

interface AiChatWidgetProps {
  widget: AiChatWidgetType;
  isStreaming: boolean;
  permissionMode?: PermissionMode;
  onChangePermissionMode?: (mode: PermissionMode) => void;
  onSendMessage: (text: string) => Promise<void>;
  onSendVoice: (audioBase64: string, mimeType: string) => Promise<void>;
  onCancelTurn: () => Promise<void>;
}

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function blobToBase64(blob: Blob, errorMessage: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error(errorMessage));
    reader.readAsDataURL(blob);
  });
}

function renderToolIcon(tool: ToolEventSummary) {
  const cls = "size-3.5 shrink-0 text-muted";
  const kind = (tool.kind ?? "").toLowerCase();
  const parsed = parseToolName(tool.name);
  const name = parsed.bareName;
  if (parsed.isOpenBoardMcp || name.includes("board_")) {
    return <Blocks className={cls} aria-hidden="true" />;
  }
  if (kind === "read" || name.includes("read") || name.includes("view")) {
    return <FileText className={cls} aria-hidden="true" />;
  }
  if (kind === "edit" || kind === "write" || name.includes("edit") || name.includes("write")) {
    return <Pencil className={cls} aria-hidden="true" />;
  }
  if (kind === "execute" || name.includes("command") || name.includes("bash") || name.includes("shell")) {
    return <Terminal className={cls} aria-hidden="true" />;
  }
  if (kind === "search" || name.includes("grep") || name.includes("search") || name.includes("find")) {
    return <Search className={cls} aria-hidden="true" />;
  }
  return <Wrench className={cls} aria-hidden="true" />;
}

function AgentProgressBlock({ msg }: { msg: ChatMessage }) {
  const { locale, t } = useI18n();
  const tools = msg.toolEvents ?? [];
  const plan = msg.plan ?? [];
  const thought = (msg.thought ?? "").trim();
  const isStreaming = Boolean(msg.streaming);

  const [expanded, setExpanded] = useState(isStreaming);
  const [elapsedMs, setElapsedMs] = useState<number>(msg.turnDurationMs ?? 0);
  const startTimeRef = useRef<number>(Date.parse(msg.createdAt) || Date.now());

  useEffect(() => {
    if (isStreaming) {
      setExpanded(true);
      const timer = window.setInterval(() => {
        setElapsedMs(Math.max(0, Date.now() - startTimeRef.current));
      }, 250);
      return () => window.clearInterval(timer);
    }
    setExpanded(false);
    if (msg.turnDurationMs !== undefined) setElapsedMs(msg.turnDurationMs);
    return undefined;
  }, [isStreaming, msg.turnDurationMs]);

  const runningTool = tools.find((t) => t.status === "running");
  const failedCount = tools.filter((t) => t.status === "failed").length;
  const activePlan = plan.find((p) => p.status === "in_progress");
  const completedPlanCount = plan.filter((p) => p.status === "completed").length;

  const hasProgressData = tools.length > 0 || plan.length > 0 || thought.length > 0;
  if (!hasProgressData && !isStreaming) return null;

  const runningToolLabel = runningTool
    ? getLocalizedToolLabel(runningTool.name, runningTool.label, locale)
    : "";

  const headline = isStreaming
    ? runningTool
      ? runningTool.detail
        ? `${runningToolLabel} · ${runningTool.detail}`
        : runningToolLabel
      : activePlan
        ? activePlan.content
        : thought
          ? t("chat.thinking")
          : t("chat.processing")
    : tools.length > 0
      ? failedCount > 0
        ? t("chat.stepsWithErrors", { count: tools.length, failed: failedCount })
        : t("chat.stepsDone", { count: tools.length })
      : plan.length > 0
        ? t("chat.planSummary", { done: completedPlanCount, total: plan.length })
        : t("chat.thoughtDone");

  const durationText = formatDurationMs(isStreaming ? elapsedMs : msg.turnDurationMs);

  return (
    <Disclosure isExpanded={expanded} onExpandedChange={setExpanded} className="w-full max-w-full">
      <Disclosure.Heading className="m-0">
        <Button slot="trigger" size="sm" variant="tertiary" className="max-w-full justify-start">
          {isStreaming ? (
            <Spinner size="sm" color="accent" />
          ) : failedCount > 0 ? (
            <XCircle className="size-3.5 text-danger shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-3.5 text-success shrink-0" aria-hidden="true" />
          )}
          <span className="truncate text-xs min-w-0">{headline}</span>
          {durationText ? (
            <span className="font-mono text-xs text-muted tabular-nums shrink-0">
              {durationText}
            </span>
          ) : null}
          <Disclosure.Indicator>
            <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
          </Disclosure.Indicator>
        </Button>
      </Disclosure.Heading>

      {hasProgressData ? (
        <Disclosure.Content>
          <Disclosure.Body className="pt-2">
            <Surface variant="secondary" className="rounded-2xl p-3 flex flex-col gap-3">
              {plan.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-muted">
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <ListChecks className="size-3.5 text-accent" aria-hidden="true" />
                      <span>{t("chat.planHeading")}</span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {completedPlanCount}/{plan.length}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    {plan.map((step, i) => (
                      <div key={i} className="flex items-start gap-2 text-xs min-w-0">
                        {step.status === "completed" ? (
                          <Check className="size-3.5 text-success shrink-0 mt-0.5" aria-hidden="true" />
                        ) : step.status === "in_progress" ? (
                          <Spinner size="sm" color="accent" className="shrink-0 mt-0.5" />
                        ) : (
                          <Circle className="size-3 text-muted shrink-0 mt-1" aria-hidden="true" />
                        )}
                        <span
                          className={`min-w-0 break-words ${
                            step.status === "completed"
                              ? "text-muted line-through"
                              : step.status === "in_progress"
                                ? "text-foreground font-medium"
                                : "text-muted"
                          }`}
                        >
                          {step.content}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {thought ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                    <Brain className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t("chat.thoughtHeading")}</span>
                  </div>
                  <div className="max-h-32 overflow-y-auto rounded-xl bg-surface px-3 py-2 text-xs text-muted whitespace-pre-wrap break-words leading-relaxed">
                    {thought}
                  </div>
                </div>
              ) : null}

              {tools.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  {tools.map((tool) => (
                    <div key={tool.id} className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {renderToolIcon(tool)}
                          <span className="font-medium text-foreground shrink-0">
                            {getLocalizedToolLabel(tool.name, tool.label, locale)}
                          </span>
                          {tool.detail ? (
                            <span className="font-mono text-muted truncate min-w-0">
                              {tool.detail}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {tool.durationMs !== undefined ? (
                            <span className="font-mono text-xs text-muted tabular-nums">
                              {formatDurationMs(tool.durationMs)}
                            </span>
                          ) : null}
                          <Chip
                            size="sm"
                            variant="soft"
                            color={
                              tool.status === "completed"
                                ? "success"
                                : tool.status === "failed"
                                  ? "danger"
                                  : "accent"
                            }
                          >
                            <Chip.Label>
                              {tool.status === "completed"
                                ? t("chat.toolDone")
                                : tool.status === "failed"
                                  ? t("chat.toolFailed")
                                  : t("chat.toolRunning")}
                            </Chip.Label>
                          </Chip>
                        </div>
                      </div>
                      {tool.output && tool.status === "failed" ? (
                        <div className="pl-5 text-xs font-mono text-danger break-words">
                          {tool.output}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </Surface>
          </Disclosure.Body>
        </Disclosure.Content>
      ) : null}
    </Disclosure>
  );
}

export function AiChatWidget({
  widget,
  isStreaming,
  permissionMode,
  onChangePermissionMode,
  onSendMessage,
  onSendVoice,
  onCancelTurn,
}: AiChatWidgetProps) {
  const { locale, t } = useI18n();
  const [inputText, setInputText] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isPinnedBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  const { messages } = widget.data;
  const lastMsg = messages[messages.length - 1];

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [inputText]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distance < 48;
    isPinnedBottomRef.current = pinned;
    setShowScrollBottom(!pinned && el.scrollHeight > el.clientHeight + 80);
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isPinnedBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  useEffect(() => {
    if (!isPinnedBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [
    messages.length,
    lastMsg?.text,
    lastMsg?.thought,
    lastMsg?.toolEvents?.length,
    lastMsg?.plan?.length,
  ]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      speechRef.current?.stop();
    };
  }, []);

  const handleSubmit = async () => {
    const trimmed = inputText.trim();
    if (!trimmed) {
      setInputError(t("chat.inputRequired"));
      return;
    }
    if (isSubmitting || isStreaming) return;
    setInputError(null);
    setIsSubmitting(true);
    isPinnedBottomRef.current = true;
    try {
      setInputText("");
      await onSendMessage(trimmed);
    } catch (err) {
      setInputText(trimmed);
      setInputError(err instanceof Error ? err.message : t("chat.sendError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleVoiceRecording = async () => {
    setVoiceError(null);

    if (isRecording) {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      if (speechRef.current) {
        speechRef.current.stop();
        speechRef.current = null;
      }
      setIsRecording(false);
      return;
    }

    if (
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function" &&
      typeof MediaRecorder !== "undefined"
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : MediaRecorder.isTypeSupported("audio/mp4")
            ? "audio/mp4"
            : "";
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        chunksRef.current = [];
        recorder.ondataavailable = (evt) => {
          if (evt.data.size > 0) chunksRef.current.push(evt.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const mimeType = recorder.mimeType || "audio/webm";
          const blob = new Blob(chunksRef.current, { type: mimeType });
          chunksRef.current = [];
          if (blob.size === 0) return;
          try {
            const base64 = await blobToBase64(blob, t("chat.voiceReadError"));
            await onSendVoice(base64, mimeType);
          } catch (err) {
            setVoiceError(err instanceof Error ? err.message : t("chat.voiceSendError"));
          }
        };

        recorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        return;
      } catch {
        // Fallback to Web Speech API
      }
    }

    const SpeechCtor =
      (
        window as unknown as {
          SpeechRecognition?: SpeechRecognitionCtor;
          webkitSpeechRecognition?: SpeechRecognitionCtor;
        }
      ).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: SpeechRecognitionCtor })
        .webkitSpeechRecognition;

    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = locale === "zh" ? "zh-CN" : "en-US";
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;
        recognition.onresult = (evt) => {
          const transcript = evt.results[0]?.[0]?.transcript?.trim();
          if (transcript) {
            setInputText((prev) => (prev ? `${prev} ${transcript}` : transcript));
            setInputError(null);
          }
        };
        recognition.onerror = () => {
          setVoiceError(t("chat.voiceNoAudio"));
          setIsRecording(false);
        };
        recognition.onend = () => setIsRecording(false);
        speechRef.current = recognition;
        recognition.start();
        setIsRecording(true);
        return;
      } catch {
        // Fall through
      }
    }

    setVoiceError(t("chat.voiceUnsupported"));
  };

  return (
    <div className="flex flex-col h-full min-h-0 relative">
      <ScrollShadow
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 p-4 md:p-5 select-text"
      >
        <div className="studio-reading-measure flex flex-col gap-5">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 text-center py-8">
              <p className="text-sm text-muted m-0">{t("chat.empty")}</p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isUser = msg.role === "user";
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const isNewTurn = isUser && prevMsg !== null && prevMsg.role !== "user";

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col gap-2 min-w-0 ${isUser ? "items-end" : "items-start"} ${
                    isNewTurn ? "border-t border-separator/70 pt-5" : ""
                  }`}
                >
                  {!isUser ? <AgentProgressBlock msg={msg} /> : null}

                  {isUser ? (
                    <Surface
                      variant="secondary"
                      className="max-w-[85%] rounded-2xl px-4 py-2.5 text-foreground"
                    >
                      <RichMarkdown markdown={msg.text} />
                    </Surface>
                  ) : msg.text ? (
                    <div className="w-full text-foreground min-w-0">
                      <RichMarkdown markdown={msg.text} />
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </ScrollShadow>

      {showScrollBottom ? (
        <div className="absolute right-4 bottom-24 z-10">
          <Button size="sm" variant="secondary" onPress={scrollToBottom} className="shadow-overlay">
            <ArrowDown className="size-3.5" aria-hidden="true" />
            <span>{t("chat.scrollToBottom")}</span>
          </Button>
        </div>
      ) : null}

      <div className="shrink-0 p-3 md:p-4 border-t border-separator bg-surface flex flex-col gap-2">
        {voiceError ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description className="text-xs">{voiceError}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}

        <TextField
          fullWidth
          isInvalid={Boolean(inputError)}
          value={inputText}
          onChange={(val) => {
            setInputText(val);
            if (inputError && val.trim()) setInputError(null);
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-medium text-muted">{t("chat.inputLabel")}</Label>
            {permissionMode && onChangePermissionMode ? (
              <Tooltip delay={400}>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs text-muted"
                  aria-label={t("chat.togglePermission")}
                  onPress={() =>
                    onChangePermissionMode(permissionMode === "auto" ? "ask" : "auto")
                  }
                >
                  {permissionMode === "auto" ? (
                    <ShieldCheck className="size-3.5 text-success" aria-hidden="true" />
                  ) : (
                    <Shield className="size-3.5 text-warning" aria-hidden="true" />
                  )}
                  <span>
                    {permissionMode === "auto"
                      ? t("board.permissionAutoChip")
                      : t("board.permissionAskChip")}
                  </span>
                </Button>
                <Tooltip.Content>
                  <p>
                    {permissionMode === "auto"
                      ? t("board.menuSwitchToAsk")
                      : t("board.menuSwitchToAuto")}
                  </p>
                </Tooltip.Content>
              </Tooltip>
            ) : null}
          </div>

          <div className="flex items-end gap-2">
            <TextArea
              ref={textareaRef}
              variant="secondary"
              rows={1}
              placeholder={t("chat.inputPlaceholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              className="flex-1 min-w-0 resize-none text-base md:text-sm min-h-10 max-h-28 overflow-y-auto"
            />
            <div className="flex items-center gap-2 shrink-0">
              <Tooltip delay={400}>
                <Button
                  isIconOnly
                  variant={isRecording ? "danger" : "secondary"}
                  aria-label={isRecording ? t("chat.stopRecording") : t("chat.voiceInput")}
                  isDisabled={isStreaming && !isRecording}
                  onPress={() => void toggleVoiceRecording()}
                >
                  {isRecording ? (
                    <Square className="size-4" aria-hidden="true" />
                  ) : (
                    <Mic className="size-4" aria-hidden="true" />
                  )}
                </Button>
                <Tooltip.Content>
                  <p>{isRecording ? t("chat.stopRecording") : t("chat.voiceInput")}</p>
                </Tooltip.Content>
              </Tooltip>

              {isStreaming ? (
                <Button
                  variant="danger-soft"
                  aria-label={t("chat.stopLabel")}
                  onPress={() => void onCancelTurn()}
                >
                  <Square className="size-4" aria-hidden="true" />
                  <span>{t("chat.stop")}</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  aria-label={t("chat.sendLabel")}
                  isPending={isSubmitting}
                  isDisabled={isSubmitting}
                  onPress={() => void handleSubmit()}
                >
                  {isSubmitting ? (
                    <Spinner size="sm" color="current" />
                  ) : (
                    <Send className="size-4" aria-hidden="true" />
                  )}
                  <span className="hidden xs:inline">{t("chat.send")}</span>
                </Button>
              )}
            </div>
          </div>
          {inputError ? <FieldError>{inputError}</FieldError> : null}
        </TextField>
      </div>
    </div>
  );
}
