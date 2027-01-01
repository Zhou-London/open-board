import type {
  AcpAgentProfile,
  AgentSessionsResponse,
  BoardIntentRequest,
  BoardIntentResponse,
  BoardState,
  CreateSessionBoardRequest,
  FileListResponse,
  FileReadResponse,
  HealthResponse,
  OpenBoardSettings,
  OpenSessionBoardRequest,
  PermissionResolveRequest,
  PromoteWidgetRequest,
  UpdateBoardRequest,
  WidgetDefinition,
  WidgetManifest,
} from "../../core/types";

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const message =
      typeof parsed === "object" && parsed !== null && "error" in parsed
        ? String((parsed as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new ApiError(res.status, message, parsed);
  }

  return parsed as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/api/health");
  },

  getSettings(): Promise<OpenBoardSettings> {
    return requestJson<OpenBoardSettings>("/api/settings");
  },

  updateSettings(patch: Partial<OpenBoardSettings>): Promise<OpenBoardSettings> {
    return requestJson<OpenBoardSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  },

  getAgents(): Promise<{ agents: AcpAgentProfile[] }> {
    return requestJson<{ agents: AcpAgentProfile[] }>("/api/agents");
  },

  discoverAgents(): Promise<{ agents: AcpAgentProfile[] }> {
    return requestJson<{ agents: AcpAgentProfile[] }>("/api/agents/discover", {
      method: "POST",
    });
  },

  getAgentSessions(agentId: string): Promise<AgentSessionsResponse> {
    return requestJson<AgentSessionsResponse>(
      `/api/agents/${encodeURIComponent(agentId)}/sessions`,
    );
  },

  createSession(
    body: CreateSessionBoardRequest,
  ): Promise<{ boardId: string; sessionId: string; board: BoardState }> {
    return requestJson<{ boardId: string; sessionId: string; board: BoardState }>(
      "/api/sessions/create",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  openSession(
    body: OpenSessionBoardRequest,
  ): Promise<{ boardId: string; sessionId: string; board: BoardState }> {
    return requestJson<{ boardId: string; sessionId: string; board: BoardState }>(
      "/api/sessions/open",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  getBoard(boardId: string): Promise<{ board: BoardState }> {
    return requestJson<{ board: BoardState }>(`/api/boards/${encodeURIComponent(boardId)}`);
  },

  updateBoard(boardId: string, body: UpdateBoardRequest): Promise<{ board: BoardState }> {
    return requestJson<{ board: BoardState }>(`/api/boards/${encodeURIComponent(boardId)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  },

  deleteBoard(boardId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/boards/${encodeURIComponent(boardId)}`, {
      method: "DELETE",
    });
  },

  sendBoardIntent(boardId: string, body: BoardIntentRequest): Promise<BoardIntentResponse> {
    return requestJson<BoardIntentResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/intent`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  cancelBoardTurn(boardId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/boards/${encodeURIComponent(boardId)}/cancel`,
      { method: "POST" },
    );
  },

  listBoardFiles(boardId: string, dir = ""): Promise<FileListResponse> {
    const qs = dir ? `?dir=${encodeURIComponent(dir)}` : "";
    return requestJson<FileListResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/files${qs}`,
    );
  },

  readBoardFile(
    boardId: string,
    relPath: string,
    startLine?: number,
    endLine?: number,
  ): Promise<FileReadResponse> {
    const params = new URLSearchParams({ path: relPath });
    if (startLine !== undefined) params.set("startLine", String(startLine));
    if (endLine !== undefined) params.set("endLine", String(endLine));
    return requestJson<FileReadResponse>(
      `/api/boards/${encodeURIComponent(boardId)}/files?${params.toString()}`,
    );
  },

  getBoardWidgets(boardId: string): Promise<{ widgets: WidgetManifest[] }> {
    return requestJson<{ widgets: WidgetManifest[] }>(
      `/api/boards/${encodeURIComponent(boardId)}/widgets`,
    );
  },

  getBoardWidgetDefinition(boardId: string, type: string): Promise<{ widget: WidgetDefinition }> {
    return requestJson<{ widget: WidgetDefinition }>(
      `/api/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(type)}/definition`,
    );
  },

  promoteBoardWidget(
    boardId: string,
    type: string,
    body: PromoteWidgetRequest,
  ): Promise<{ ok: boolean; widget: WidgetManifest }> {
    return requestJson<{ ok: boolean; widget: WidgetManifest }>(
      `/api/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(type)}/promote`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  deleteBoardWidgetDefinition(
    boardId: string,
    type: string,
  ): Promise<{ ok: boolean; type: string }> {
    return requestJson<{ ok: boolean; type: string }>(
      `/api/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(type)}/definition`,
      { method: "DELETE" },
    );
  },

  getLibraryWidgets(): Promise<{ widgets: WidgetManifest[] }> {
    return requestJson<{ widgets: WidgetManifest[] }>("/api/widgets/library");
  },

  getLibraryWidgetDefinition(type: string): Promise<{ widget: WidgetDefinition }> {
    return requestJson<{ widget: WidgetDefinition }>(
      `/api/widgets/library/${encodeURIComponent(type)}`,
    );
  },

  deleteLibraryWidget(type: string): Promise<{ ok: boolean; type: string }> {
    return requestJson<{ ok: boolean; type: string }>(
      `/api/widgets/library/${encodeURIComponent(type)}`,
      { method: "DELETE" },
    );
  },

  getWidgetBundleUrl(boardId: string, type: string, version: number): string {
    return `/api/boards/${encodeURIComponent(boardId)}/widgets/${encodeURIComponent(type)}/bundle.mjs?v=${version}`;
  },

  resolvePermission(
    requestId: string,
    body: PermissionResolveRequest,
  ): Promise<{ ok: boolean; requestId: string }> {
    return requestJson<{ ok: boolean; requestId: string }>(
      `/api/permissions/${encodeURIComponent(requestId)}`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },
};
