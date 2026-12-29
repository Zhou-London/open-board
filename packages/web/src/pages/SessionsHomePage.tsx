import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Button,
  Card,
  Chip,
  EmptyState,
  Input,
  Label,
  ListBox,
  Select,
  Separator,
  Skeleton,
  Spinner,
  Tabs,
  TextField,
  toast,
} from "@heroui/react";
import {
  ArrowRight,
  Bot,
  Folder,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  Terminal,
} from "lucide-react";
import type {
  AcpAgentProfile,
  AcpSessionSummary,
  AgentSessionsResponse,
  PermissionMode,
} from "@open-board/core";
import { AppShell } from "@/components/AppShell";
import { NewSessionModal } from "@/components/modals/NewSessionModal";
import { api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/labels";
import { useStudioSettings } from "@/lib/settings";

const SELECTED_AGENT_KEY = "open-board-selected-agent";

function readSelectedAgent(): string | null {
  try {
    const val = localStorage.getItem(SELECTED_AGENT_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function saveSelectedAgent(agentId: string): void {
  try {
    localStorage.setItem(SELECTED_AGENT_KEY, agentId);
  } catch {
    // ignore
  }
}

export function SessionsHomePage() {
  const navigate = useNavigate();
  const { settings, plugins } = useStudioSettings();

  const [agents, setAgents] = useState<AcpAgentProfile[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [agentsError, setAgentsError] = useState<string | null>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(() => readSelectedAgent());
  const [sessionsData, setSessionsData] = useState<AgentSessionsResponse | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "board">("all");
  const [openingSessionId, setOpeningSessionId] = useState<string | null>(null);
  const [newSessionOpen, setNewSessionOpen] = useState(false);

  const errorPlugins = plugins.filter((p) => p.status === "error");

  const loadAgents = useCallback(async () => {
    setAgentsLoading(true);
    setAgentsError(null);
    try {
      const res = await api.getAgents();
      setAgents(res.agents);
      setSelectedAgentId((prev) => {
        if (prev && res.agents.some((a) => a.id === prev)) return prev;
        if (settings.defaultAgentId && res.agents.some((a) => a.id === settings.defaultAgentId)) {
          return settings.defaultAgentId;
        }
        return null;
      });
    } catch (err) {
      setAgentsError(err instanceof Error ? err.message : "加载 ACP 客户端列表失败。");
    } finally {
      setAgentsLoading(false);
    }
  }, [settings.defaultAgentId]);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const loadSessions = useCallback(async (agentId: string) => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const res = await api.getAgentSessions(agentId);
      setSessionsData(res);
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : "加载会话列表失败，请重试。");
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedAgentId) {
      setSessionsData(null);
      return;
    }
    void loadSessions(selectedAgentId);
  }, [selectedAgentId, loadSessions]);

  const handleSelectAgent = (agentId: string) => {
    setSelectedAgentId(agentId);
    saveSelectedAgent(agentId);
  };

  const handleOpenSession = async (session: AcpSessionSummary) => {
    if (openingSessionId) return;
    setOpeningSessionId(session.sessionId);
    try {
      const res = await api.openSession({
        agentId: session.agentId,
        sessionId: session.sessionId,
        cwd: session.cwd,
        title: session.title,
      });
      navigate(`/board/${encodeURIComponent(res.boardId)}`);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : "打开会话白板失败，请重试。");
    } finally {
      setOpeningSessionId(null);
    }
  };

  const handleCreateSession = async (params: {
    agentId: string;
    cwd: string;
    title: string;
    permissionMode: PermissionMode;
  }) => {
    const res = await api.createSession(params);
    saveSelectedAgent(params.agentId);
    setSelectedAgentId(params.agentId);
    toast.success("已创建新白板会话");
    navigate(`/board/${encodeURIComponent(res.boardId)}`);
  };

  const recentCwds = useMemo(() => {
    const list = (sessionsData?.projects ?? []).map((p) => p.cwd);
    return Array.from(new Set(list));
  }, [sessionsData]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (sessionsData?.projects ?? [])
      .map((proj) => {
        const matchedSessions = proj.sessions.filter((s) => {
          if (filterMode === "board" && !s.hasBoard) return false;
          if (!q) return true;
          return (
            s.title.toLowerCase().includes(q) ||
            proj.projectName.toLowerCase().includes(q) ||
            proj.cwd.toLowerCase().includes(q)
          );
        });
        return { ...proj, sessions: matchedSessions };
      })
      .filter((proj) => proj.sessions.length > 0);
  }, [sessionsData, searchQuery, filterMode]);

  const activeAgent = agents.find((a) => a.id === selectedAgentId) ?? null;

  return (
    <AppShell
      title="Open Board"
      showNavSwitcher
      mobileOverflowItems={
        selectedAgentId
          ? [
              {
                id: "new-session",
                label: "新建会话",
                onAction: () => setNewSessionOpen(true),
              },
              {
                id: "switch-agent",
                label: "重选 ACP 客户端",
                onAction: () => setSelectedAgentId(null),
              },
            ]
          : undefined
      }
    >
      <div className="flex flex-col gap-6">
        {errorPlugins.map((p) => (
          <Alert key={p.id} status="warning" data-plugin-banner={p.id}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{p.name} 插件未启用</Alert.Title>
              <Alert.Description className="text-xs">
                {p.error || "插件配置校验未通过"}，请打开右上角「设置」修正目录后重试。
              </Alert.Description>
            </Alert.Content>
          </Alert>
        ))}

        {agentsLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6" aria-busy="true">
            <Skeleton className="h-36 w-full rounded-3xl" />
            <Skeleton className="h-36 w-full rounded-3xl" />
          </div>
        ) : agentsError ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content className="flex flex-col gap-4">
              <Alert.Title>无法加载 ACP 客户端</Alert.Title>
              <Alert.Description>{agentsError}</Alert.Description>
              <div>
                <Button variant="primary" onPress={() => void loadAgents()}>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>重试</span>
                </Button>
              </div>
            </Alert.Content>
          </Alert>
        ) : !selectedAgentId ? (
          /* First-visit ACP Client Picker */
          <section aria-label="选择 ACP 客户端" className="flex flex-col gap-6" data-agent-picker="true">
            <div className="flex flex-col gap-2">
              <h2 className="text-2xl font-semibold text-foreground m-0">选择 ACP 客户端</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {agents.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  disabled={!agent.installed}
                  onClick={() => handleSelectAgent(agent.id)}
                  className="text-left rounded-3xl border-0 bg-transparent p-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  <Card
                    variant="default"
                    className={`p-6 h-full gap-4 studio-motion ${
                      agent.installed ? "hover:-translate-y-0.5 ring-1 ring-separator" : ""
                    }`}
                  >
                    <Card.Header className="flex-row items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="size-10 rounded-2xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
                          <Bot className="size-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <Card.Title className="text-base md:text-lg font-semibold text-foreground m-0 truncate">
                            {agent.name}
                          </Card.Title>
                          <p className="font-mono text-xs text-muted m-0 truncate">
                            {[agent.command, ...agent.args].join(" ")}
                          </p>
                        </div>
                      </div>

                      <Chip
                        size="sm"
                        variant="soft"
                        color={agent.installed ? "success" : "default"}
                        className="shrink-0"
                      >
                        <Chip.Label>{agent.installed ? "就绪" : "未安装"}</Chip.Label>
                      </Chip>
                    </Card.Header>

                    <Card.Content className="flex-row items-center justify-between gap-2 pt-2">
                      <span className="text-xs text-muted">
                        {agent.installed ? "点击加载会话列表" : "本机未检测到可执行文件"}
                      </span>
                      {agent.installed ? (
                        <ArrowRight className="size-4 text-muted shrink-0" aria-hidden="true" />
                      ) : null}
                    </Card.Content>
                  </Card>
                </button>
              ))}
            </div>
          </section>
        ) : (
          /* Project-Grouped Sessions View */
          <div className="flex flex-col gap-6" data-sessions-view="true">
            <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-4">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <Select
                  aria-label="切换 ACP 客户端"
                  variant="secondary"
                  value={selectedAgentId}
                  onChange={(val) => {
                    if (val) handleSelectAgent(String(val));
                  }}
                  className="w-48 xs:w-56"
                >
                  <Select.Trigger>
                    <Select.Value className="truncate font-semibold" />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover placement="bottom start" className="min-w-56">
                    <ListBox>
                      {agents.map((ag) => (
                        <ListBox.Item key={ag.id} id={ag.id} textValue={ag.name}>
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className="truncate">{ag.name}</span>
                            <Chip size="sm" variant="soft" color={ag.installed ? "success" : "default"}>
                              <Chip.Label>{ag.installed ? "就绪" : "未安装"}</Chip.Label>
                            </Chip>
                          </div>
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
                {sessionsData ? (
                  <Chip size="sm" variant="soft" color="default" className="shrink-0">
                    <Chip.Label className="font-mono tabular-nums">
                      {sessionsData.totalSessions} 会话
                    </Chip.Label>
                  </Chip>
                ) : null}
                <span className="sr-only">{activeAgent?.name ?? selectedAgentId}</span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  isIconOnly
                  variant="secondary"
                  aria-label="刷新会话列表"
                  isDisabled={sessionsLoading}
                  onPress={() => void loadSessions(selectedAgentId)}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="primary"
                  onPress={() => setNewSessionOpen(true)}
                  className="flex-1 xs:flex-initial"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>新建会话</span>
                </Button>
              </div>
            </div>

            {/* Search & Board-only filter */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <TextField
                fullWidth
                value={searchQuery}
                onChange={setSearchQuery}
                className="md:max-w-sm"
              >
                <Label className="sr-only">搜索项目或会话</Label>
                <div className="relative flex items-center">
                  <Search
                    className="size-4 text-muted absolute left-3 pointer-events-none"
                    aria-hidden="true"
                  />
                  <Input
                    variant="secondary"
                    placeholder="搜索项目名、路径或会话标题…"
                    className="pl-9 w-full text-base md:text-sm"
                  />
                </div>
              </TextField>

              <Tabs
                selectedKey={filterMode}
                onSelectionChange={(k) => setFilterMode(String(k) === "board" ? "board" : "all")}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="会话筛选">
                    <Tabs.Tab id="all" className="px-3 whitespace-nowrap">
                      全部会话
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="board" className="px-3 whitespace-nowrap">
                      白板会话
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>

            {sessionsLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" aria-busy="true">
                <Skeleton className="h-32 w-full rounded-3xl" />
                <Skeleton className="h-32 w-full rounded-3xl" />
                <Skeleton className="h-32 w-full rounded-3xl" />
              </div>
            ) : sessionsError ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content className="flex flex-col gap-3">
                  <Alert.Title>无法加载会话列表</Alert.Title>
                  <Alert.Description>{sessionsError}</Alert.Description>
                  <div>
                    <Button variant="primary" size="sm" onPress={() => void loadSessions(selectedAgentId)}>
                      重试
                    </Button>
                  </div>
                </Alert.Content>
              </Alert>
            ) : filteredProjects.length === 0 ? (
              <Card variant="default" className="p-8">
                <Card.Content>
                  <EmptyState className="flex flex-col items-center gap-4 text-center py-6">
                    <p className="text-base font-medium text-foreground m-0">
                      {searchQuery || filterMode === "board"
                        ? "没有匹配的会话"
                        : "当前客户端暂无会话"}
                    </p>
                    <Button variant="primary" onPress={() => setNewSessionOpen(true)}>
                      <Plus className="size-4" aria-hidden="true" />
                      <span>新建会话</span>
                    </Button>
                  </EmptyState>
                </Card.Content>
              </Card>
            ) : (
              <div className="flex flex-col gap-8">
                {filteredProjects.map((project) => (
                  <section
                    key={project.cwd}
                    aria-label={project.projectName}
                    className="flex flex-col gap-3"
                    data-project-group={project.projectName}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Folder className="size-4 text-accent shrink-0" aria-hidden="true" />
                        <h3 className="text-base font-semibold text-foreground m-0 truncate">
                          {project.projectName}
                        </h3>
                        <span className="hidden md:inline font-mono text-xs text-muted truncate">
                          {project.cwd}
                        </span>
                      </div>
                      <Chip size="sm" variant="soft" color="default" className="shrink-0">
                        <Chip.Label className="font-mono tabular-nums">
                          {project.sessions.length}
                        </Chip.Label>
                      </Chip>
                    </div>

                    <Separator />

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {project.sessions.map((sess) => {
                        const isOpening = openingSessionId === sess.sessionId;
                        return (
                          <button
                            key={sess.sessionId}
                            type="button"
                            disabled={openingSessionId !== null}
                            onClick={() => void handleOpenSession(sess)}
                            className="text-left rounded-3xl border-0 bg-transparent p-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                          >
                            <Card
                              variant="default"
                              className={`p-5 h-full justify-between gap-4 studio-motion hover:-translate-y-0.5 ${
                                sess.hasBoard ? "ring-1 ring-accent/35" : ""
                              }`}
                            >
                              <Card.Header className="flex-row items-start justify-between gap-2">
                                <Card.Title className="text-sm font-semibold text-foreground m-0 line-clamp-2 leading-snug">
                                  {sess.title}
                                </Card.Title>
                                {isOpening ? (
                                  <Spinner size="sm" color="accent" className="shrink-0" />
                                ) : null}
                              </Card.Header>

                              <Card.Content className="flex-row items-center justify-between gap-2 pt-2">
                                <Chip
                                  size="sm"
                                  variant="soft"
                                  color={sess.hasBoard ? "accent" : "default"}
                                >
                                  <Chip.Label className="flex items-center gap-1 text-xs">
                                    {sess.hasBoard ? (
                                      <>
                                        <LayoutGrid className="size-3" aria-hidden="true" />
                                        <span className="tabular-nums">
                                          白板 · {sess.widgetCount} 组件
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        <Terminal className="size-3" aria-hidden="true" />
                                        <span>ACP 会话</span>
                                      </>
                                    )}
                                  </Chip.Label>
                                </Chip>

                                <span className="font-mono text-xs text-muted tabular-nums shrink-0">
                                  {formatRelativeTime(sess.updatedAt)}
                                </span>
                              </Card.Content>
                            </Card>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <NewSessionModal
        isOpen={newSessionOpen}
        agents={agents}
        initialAgentId={selectedAgentId ?? ""}
        recentCwds={recentCwds}
        defaultPermissionMode={settings.defaultPermissionMode}
        onClose={() => setNewSessionOpen(false)}
        onCreate={handleCreateSession}
      />
    </AppShell>
  );
}
