import { useEffect, useRef, useState } from "react";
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
import { ChevronDown, Mic, Send, Shield, ShieldCheck, Square, Wrench } from "lucide-react";
import type { AiChatWidget as AiChatWidgetType, PermissionMode } from "../../../core/types";
import { RichMarkdown } from "../RichMarkdown";

interface AiChatWidgetProps {
  widget: AiChatWidgetType;
  slug?: string;
  assetBaseUrl?: string;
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

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => reject(new Error("无法读取录音文件"));
    reader.readAsDataURL(blob);
  });
}

export function AiChatWidget({
  widget,
  slug,
  assetBaseUrl,
  isStreaming,
  permissionMode,
  onChangePermissionMode,
  onSendMessage,
  onSendVoice,
  onCancelTurn,
}: AiChatWidgetProps) {
  const [inputText, setInputText] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  const { messages } = widget.data;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 112;
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [inputText]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, messages[messages.length - 1]?.text]);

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
      setInputError("请先输入你的想法或问题再发送。");
      return;
    }
    if (isSubmitting || isStreaming) return;
    setInputError(null);
    setIsSubmitting(true);
    try {
      setInputText("");
      await onSendMessage(trimmed);
    } catch (err) {
      setInputText(trimmed);
      setInputError(err instanceof Error ? err.message : "发送失败，请稍后重试。");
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
            const base64 = await blobToBase64(blob);
            await onSendVoice(base64, mimeType);
          } catch (err) {
            setVoiceError(
              err instanceof Error ? err.message : "语音发送失败，请重试或改为文字输入。",
            );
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
      (window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor })
        .SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: SpeechRecognitionCtor }).webkitSpeechRecognition;

    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = "zh-CN";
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
          setVoiceError("语音识别未获取到音频，请检查麦克风权限或改用文字输入。");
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

    setVoiceError("当前浏览器无法开启麦克风录音，请改用文字输入或检查麦克风权限。");
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <ScrollShadow ref={scrollContainerRef} className="flex-1 min-h-0 p-4 md:p-5 select-text">
        <div className="studio-reading-measure flex flex-col gap-5">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-4 text-center py-8">
              <p className="text-sm text-muted m-0">
                直接提问开始，Agent 可在白板上生成卡片、代码预览与交互实验。
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isUser = msg.role === "user";
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const isNewTurn = isUser && prevMsg !== null && prevMsg.role !== "user";
              const tools = msg.toolEvents ?? [];
              const runningTool = tools.find((t) => t.status === "running");

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col gap-2 ${isUser ? "items-end" : "items-start"} ${
                    isNewTurn ? "border-t border-separator/70 pt-5" : ""
                  }`}
                >
                  {!isUser && tools.length > 0 ? (
                    <Disclosure className="w-full max-w-full">
                      <Disclosure.Heading className="m-0">
                        <Button
                          slot="trigger"
                          size="sm"
                          variant="tertiary"
                          className="max-w-full"
                        >
                          {runningTool ? (
                            <Spinner size="sm" color="accent" />
                          ) : (
                            <Wrench className="size-4 shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate text-xs">
                            {runningTool
                              ? runningTool.label
                              : `已完成 ${tools.length} 项白板操作`}
                          </span>
                          <Disclosure.Indicator>
                            <ChevronDown className="size-4" aria-hidden="true" />
                          </Disclosure.Indicator>
                        </Button>
                      </Disclosure.Heading>
                      <Disclosure.Content>
                        <Disclosure.Body className="pt-2">
                          <Surface
                            variant="secondary"
                            className="rounded-2xl p-2 flex flex-col gap-2"
                          >
                            {tools.map((tool) => (
                              <div
                                key={tool.id}
                                className="flex items-center justify-between gap-2 px-2 text-xs text-muted"
                              >
                                <span className="truncate">{tool.label}</span>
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
                                      ? "完成"
                                      : tool.status === "failed"
                                        ? "失败"
                                        : "进行中"}
                                  </Chip.Label>
                                </Chip>
                              </div>
                            ))}
                          </Surface>
                        </Disclosure.Body>
                      </Disclosure.Content>
                    </Disclosure>
                  ) : null}

                  {isUser ? (
                    <Surface
                      variant="secondary"
                      className="max-w-[85%] rounded-2xl px-4 py-2.5 text-foreground"
                    >
                      <RichMarkdown markdown={msg.text} slug={slug} assetBaseUrl={assetBaseUrl} />
                    </Surface>
                  ) : (
                    <div className="w-full text-foreground">
                      {msg.text ? (
                        <RichMarkdown markdown={msg.text} slug={slug} assetBaseUrl={assetBaseUrl} />
                      ) : msg.streaming ? (
                        <div className="flex items-center gap-2 text-sm text-muted">
                          <Spinner size="sm" color="accent" />
                          <span>正在思考与整理白板...</span>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </ScrollShadow>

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
            <Label className="text-xs font-medium text-muted">提问或指令</Label>
            {permissionMode && onChangePermissionMode ? (
              <Tooltip delay={400}>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs text-muted"
                  aria-label="切换会话权限模式"
                  onPress={() =>
                    onChangePermissionMode(permissionMode === "auto" ? "ask" : "auto")
                  }
                >
                  {permissionMode === "auto" ? (
                    <ShieldCheck className="size-3.5 text-success" aria-hidden="true" />
                  ) : (
                    <Shield className="size-3.5 text-warning" aria-hidden="true" />
                  )}
                  <span>{permissionMode === "auto" ? "自动权限" : "逐项审批"}</span>
                </Button>
                <Tooltip.Content>
                  <p>点击切换：{permissionMode === "auto" ? "自动放行" : "写文件/执行命令弹窗审批"}</p>
                </Tooltip.Content>
              </Tooltip>
            ) : null}
          </div>

          <div className="flex items-end gap-2">
            <TextArea
              ref={textareaRef}
              variant="secondary"
              rows={1}
              placeholder="输入问题…"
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
                  aria-label={isRecording ? "停止语音录制" : "语音输入"}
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
                  <p>{isRecording ? "停止录音" : "语音输入"}</p>
                </Tooltip.Content>
              </Tooltip>

              {isStreaming ? (
                <Button
                  variant="danger-soft"
                  aria-label="停止当前回复"
                  onPress={() => void onCancelTurn()}
                >
                  <Square className="size-4" aria-hidden="true" />
                  <span>停止</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  aria-label="发送消息"
                  isPending={isSubmitting}
                  isDisabled={isSubmitting}
                  onPress={() => void handleSubmit()}
                >
                  {isSubmitting ? (
                    <Spinner size="sm" color="current" />
                  ) : (
                    <Send className="size-4" aria-hidden="true" />
                  )}
                  <span className="hidden xs:inline">发送</span>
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
