import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Button,
  Card,
  Chip,
  Disclosure,
  EmptyState,
  Input,
  Label,
  ListBox,
  Select,
  Separator,
  Skeleton,
  Spinner,
  Surface,
  Tabs,
  TextField,
  toast,
} from "@heroui/react";
import {
  ArrowRight,
  Blocks,
  Bot,
  ChevronDown,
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
} from "../../core/types";
import { AppShell } from "../components/AppShell";
import { NewSessionModal } from "../components/modals/NewSessionModal";
import { WidgetLibraryModal } from "../components/modals/WidgetLibraryModal";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatRelativeTime } from "../lib/labels";
import { useOpenBoardSettings } from "../lib/settings";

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
    // Ignore restricted storage
  }
}

export function SessionsHomePage() {
  const navigate = useNavigate();
  const { settings } = useOpenBoardSettings();
  const { locale, t } = useI18n();

  const [agents, setAgents] = useState<AcpAgentProfile[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [agentsError, setAgentsError] = useState<string | null>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(() => readSelectedAgent());
  const [sessionsData, setSessionsData] = useState<AgentSessionsResponse | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "board">("all");
  const [openingSessionId, setOpeningSessionId] = useState<string | null>(null);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const loadAgents = useCallback(async () => {
    setAgentsLoading(true);
    setAgentsError(null);
    try {
      const res = await api.getAgents();
      setAgents(res.agents);
      setSelectedAgentId((prev) => {
        if (prev && res.agents.some((a) => a.id === prev && a.installed)) return prev;
        if (
          settings.defaultAgentId &&
          res.agents.some((a) => a.id === settings.defaultAgentId && a.installed)
        ) {
          return settings.defaultAgentId;
        }
        return null;
      });
    } catch (err) {
      setAgentsError(err instanceof Error ? err.message : t("home.loadAgentsError"));
    } finally {
      setAgentsLoading(false);
    }
  }, [settings.defaultAgentId, t]);

  const handleDiscoverAgents = async () => {
    if (discovering) return;
    setDiscovering(true);
    try {
      const res = await api.discoverAgents();
      setAgents(res.agents);
      const installedCount = res.agents.filter((a) => a.installed).length;
      toast.success(t("home.rescanSuccess", { count: installedCount }));
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : t("home.rescanError"));
    } finally {
      setDiscovering(false);
    }
  };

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
      setSessionsError(err instanceof Error ? err.message : t("home.loadSessionsError"));
    } finally {
      setSessionsLoading(false);
    }
  }, [t]);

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
      toast.danger(err instanceof Error ? err.message : t("home.openSessionError"));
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
    toast.success(t("home.sessionCreated"));
    navigate(`/board/${encodeURIComponent(res.boardId)}`);
  };

  const installedAgents = useMemo(() => agents.filter((a) => a.installed), [agents]);
  const unavailableAgents = useMemo(() => agents.filter((a) => !a.installed), [agents]);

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
      headerActions={
        <Button
          size="sm"
          variant="ghost"
          aria-label={t("home.openLibrary")}
          data-testid="open-library-btn"
          onPress={() => setLibraryOpen(true)}
        >
          <Blocks className="size-4" aria-hidden="true" />
          <span className="hidden xs:inline">{t("home.library")}</span>
        </Button>
      }
      mobileOverflowItems={[
        ...(selectedAgentId
          ? [
              {
                id: "new-session",
                label: t("home.newSession"),
                onAction: () => setNewSessionOpen(true),
              },
              {
                id: "switch-agent",
                label: t("home.switchAgent"),
                onAction: () => setSelectedAgentId(null),
              },
            ]
          : []),
        {
          id: "discover-agents",
          label: t("home.rescanClients"),
          onAction: () => void handleDiscoverAgents(),
        },
        {
          id: "widget-library",
          label: t("home.library"),
          onAction: () => setLibraryOpen(true),
        },
      ]}
    >
      <div className="flex flex-col gap-6">
        {agentsLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6" aria-busy="true">
            <Skeleton className="h-36 w-full rounded-3xl" />
            <Skeleton className="h-36 w-full rounded-3xl" />
          </div>
        ) : agentsError ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content className="flex flex-col gap-4">
              <Alert.Title>{t("home.loadAgentsErrorTitle")}</Alert.Title>
              <Alert.Description>{agentsError}</Alert.Description>
              <div>
                <Button variant="primary" onPress={() => void loadAgents()}>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>{t("common.retry")}</span>
                </Button>
              </div>
            </Alert.Content>
          </Alert>
        ) : !selectedAgentId ? (
          <section aria-label={t("home.selectAgent")} className="flex flex-col gap-6" data-agent-picker="true">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <h2 className="text-2xl font-semibold text-foreground m-0">{t("home.selectAgent")}</h2>
              <Button
                size="sm"
                variant="secondary"
                data-testid="discover-agents-btn"
                isPending={discovering}
                isDisabled={discovering}
                onPress={() => void handleDiscoverAgents()}
              >
                {discovering ? (
                  <Spinner size="sm" color="current" />
                ) : (
                  <RefreshCw className="size-4" aria-hidden="true" />
                )}
                <span>{t("home.rescan")}</span>
              </Button>
            </div>

            {installedAgents.length === 0 ? (
              <Card variant="default" className="p-8">
                <Card.Content>
                  <EmptyState className="flex flex-col items-center gap-4 text-center py-4">
                    <p className="text-base font-medium text-foreground m-0">
                      {t("home.noAgentsTitle")}
                    </p>
                    <p className="text-sm text-muted m-0">
                      {t("home.noAgentsHint")}
                    </p>
                    <Button
                      variant="primary"
                      isPending={discovering}
                      isDisabled={discovering}
                      onPress={() => void handleDiscoverAgents()}
                    >
                      <RefreshCw className="size-4" aria-hidden="true" />
                      <span>{t("home.rescan")}</span>
                    </Button>
                  </EmptyState>
                </Card.Content>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {installedAgents.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => handleSelectAgent(agent.id)}
                    className="text-left rounded-3xl border-0 bg-transparent p-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    <Card
                      variant="default"
                      className="p-6 h-full gap-4 studio-motion hover:-translate-y-0.5 ring-1 ring-separator"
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

                        <Chip size="sm" variant="soft" color="success" className="shrink-0">
                          <Chip.Label>{t("common.ready")}</Chip.Label>
                        </Chip>
                      </Card.Header>

                      <Card.Content className="flex-row items-center justify-between gap-2 pt-2">
                        <span className="text-xs text-muted">{t("home.openSessions")}</span>
                        <ArrowRight className="size-4 text-muted shrink-0" aria-hidden="true" />
                      </Card.Content>
                    </Card>
                  </button>
                ))}
              </div>
            )}

            {unavailableAgents.length > 0 ? (
              <Disclosure>
                <Disclosure.Heading className="m-0">
                  <Button
                    slot="trigger"
                    size="sm"
                    variant="ghost"
                    data-testid="toggle-supported-agents"
                    className="text-muted"
                  >
                    <span>{t("home.otherSupportedAgents", { count: unavailableAgents.length })}</span>
                    <Disclosure.Indicator>
                      <ChevronDown className="size-4" aria-hidden="true" />
                    </Disclosure.Indicator>
                  </Button>
                </Disclosure.Heading>
                <Disclosure.Content>
                  <Disclosure.Body className="pt-3">
                    <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-3 gap-3">
                      {unavailableAgents.map((agent) => (
                        <Surface
                          key={agent.id}
                          variant="secondary"
                          className="rounded-2xl px-4 py-3 flex items-center justify-between gap-2 min-w-0"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-foreground m-0 truncate">
                              {agent.name}
                            </p>
                            <p className="font-mono text-xs text-muted m-0 truncate">
                              {[agent.command, ...agent.args].join(" ")}
                            </p>
                          </div>
                          <Chip size="sm" variant="soft" color="default" className="shrink-0">
                            <Chip.Label>{t("common.notInstalled")}</Chip.Label>
                          </Chip>
                        </Surface>
                      ))}
                    </div>
                  </Disclosure.Body>
                </Disclosure.Content>
              </Disclosure>
            ) : null}
          </section>
        ) : (
          <div className="flex flex-col gap-6" data-sessions-view="true">
            <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-4">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <Select
                  aria-label={t("home.switchAgent")}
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
                    <ListBox className="max-h-72 overflow-y-auto">
                      {agents.map((ag) => (
                        <ListBox.Item
                          key={ag.id}
                          id={ag.id}
                          textValue={ag.name}
                          isDisabled={!ag.installed}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className="truncate">{ag.name}</span>
                            <Chip
                              size="sm"
                              variant="soft"
                              color={ag.installed ? "success" : "default"}
                            >
                              <Chip.Label>
                                {ag.installed ? t("common.ready") : t("common.notInstalled")}
                              </Chip.Label>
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
                      {t("home.sessionsCount", { count: sessionsData.totalSessions })}
                    </Chip.Label>
                  </Chip>
                ) : null}
                <span className="sr-only">{activeAgent?.name ?? selectedAgentId}</span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  isIconOnly
                  variant="secondary"
                  aria-label={t("home.refreshSessions")}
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
                  <span>{t("home.newSession")}</span>
                </Button>
              </div>
            </div>

            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <TextField
                fullWidth
                value={searchQuery}
                onChange={setSearchQuery}
                className="md:max-w-sm"
              >
                <Label className="sr-only">{t("home.searchLabel")}</Label>
                <div className="relative flex items-center">
                  <Search
                    className="size-4 text-muted absolute left-3 pointer-events-none"
                    aria-hidden="true"
                  />
                  <Input
                    variant="secondary"
                    placeholder={t("home.searchPlaceholder")}
                    className="pl-9 w-full text-base md:text-sm"
                  />
                </div>
              </TextField>

              <Tabs
                selectedKey={filterMode}
                onSelectionChange={(k) => setFilterMode(String(k) === "board" ? "board" : "all")}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label={t("home.filterLabel")}>
                    <Tabs.Tab id="all" className="px-3 whitespace-nowrap">
                      {t("home.filterAll")}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="board" className="px-3 whitespace-nowrap">
                      {t("home.filterBoard")}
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
                  <Alert.Title>{t("home.loadSessionsErrorTitle")}</Alert.Title>
                  <Alert.Description>{sessionsError}</Alert.Description>
                  <div>
                    <Button
                      variant="primary"
                      size="sm"
                      onPress={() => void loadSessions(selectedAgentId)}
                    >
                      {t("common.retry")}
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
                        ? t("home.emptyMatched")
                        : t("home.emptySessions")}
                    </p>
                    <Button variant="primary" onPress={() => setNewSessionOpen(true)}>
                      <Plus className="size-4" aria-hidden="true" />
                      <span>{t("home.newSession")}</span>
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
                                          {t("home.boardBadge", { count: sess.widgetCount })}
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        <Terminal className="size-3" aria-hidden="true" />
                                        <span>{t("home.acpSessionBadge")}</span>
                                      </>
                                    )}
                                  </Chip.Label>
                                </Chip>

                                <span className="font-mono text-xs text-muted tabular-nums shrink-0">
                                  {formatRelativeTime(sess.updatedAt, locale)}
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

      <WidgetLibraryModal
        isOpen={libraryOpen}
        onClose={() => setLibraryOpen(false)}
      />
    </AppShell>
  );
}
