import type {
  BoardStorageAdapter,
  ExtensionRouteContext,
  McpToolRegistration,
  OpenBoardExtension,
  OpenBoardExtensionApi,
  PermissionHookInput,
  PermissionHookResult,
  PromptHookInput,
} from '../core/extension.js';
import type { BoardStore } from './board-store.js';
import type { OpenBoardMcpServer } from './mcp-server.js';

export class ExtensionRegistry {
  private readonly extensions: OpenBoardExtension[] = [];
  private readonly permissionHooks: Array<(input: PermissionHookInput) => PermissionHookResult | null> = [];
  private readonly promptHooks: Array<(input: PromptHookInput) => Promise<string | null> | string | null> = [];
  private readonly routeHandlers: Array<(ctx: ExtensionRouteContext) => Promise<boolean>> = [];
  private readonly store: BoardStore;
  private readonly mcpServer: OpenBoardMcpServer;
  private readonly apiFactory: (registrations: {
    registerStorageAdapter: (adapter: BoardStorageAdapter) => void;
    registerMcpTool: (tool: McpToolRegistration) => void;
    registerPermissionHook: (hook: (input: PermissionHookInput) => PermissionHookResult | null) => void;
    registerPromptHook: (hook: (input: PromptHookInput) => Promise<string | null> | string | null) => void;
    registerRouteHandler: (handler: (ctx: ExtensionRouteContext) => Promise<boolean>) => void;
  }) => OpenBoardExtensionApi;

  constructor(options: {
    store: BoardStore;
    mcpServer: OpenBoardMcpServer;
    createBaseApi: (registrations: {
      registerStorageAdapter: (adapter: BoardStorageAdapter) => void;
      registerMcpTool: (tool: McpToolRegistration) => void;
      registerPermissionHook: (hook: (input: PermissionHookInput) => PermissionHookResult | null) => void;
      registerPromptHook: (hook: (input: PromptHookInput) => Promise<string | null> | string | null) => void;
      registerRouteHandler: (handler: (ctx: ExtensionRouteContext) => Promise<boolean>) => void;
    }) => OpenBoardExtensionApi;
  }) {
    this.store = options.store;
    this.mcpServer = options.mcpServer;
    this.apiFactory = options.createBaseApi;
  }

  async mount(extension: OpenBoardExtension): Promise<void> {
    const api = this.apiFactory({
      registerStorageAdapter: (adapter) => this.store.registerAdapter(adapter),
      registerMcpTool: (tool) => this.mcpServer.registerTool(tool),
      registerPermissionHook: (hook) => this.permissionHooks.push(hook),
      registerPromptHook: (hook) => this.promptHooks.push(hook),
      registerRouteHandler: (handler) => this.routeHandlers.push(handler),
    });
    await extension.setup(api);
    this.extensions.push(extension);
  }

  getPermissionHooks(): Array<(input: PermissionHookInput) => PermissionHookResult | null> {
    return this.permissionHooks;
  }

  async collectExtraPrompts(input: PromptHookInput): Promise<string[]> {
    const parts: string[] = [];
    for (const hook of this.promptHooks) {
      const text = await hook(input);
      if (text && text.trim()) parts.push(text.trim());
    }
    return parts;
  }

  async dispatchRoute(ctx: ExtensionRouteContext): Promise<boolean> {
    for (const handler of this.routeHandlers) {
      if (await handler(ctx)) return true;
    }
    return false;
  }

  listIds(): string[] {
    return this.extensions.map((ext) => ext.id);
  }

  async shutdown(): Promise<void> {
    for (const ext of this.extensions) {
      if (ext.teardown) {
        try {
          await ext.teardown();
        } catch {
          // non-fatal teardown
        }
      }
    }
  }
}
