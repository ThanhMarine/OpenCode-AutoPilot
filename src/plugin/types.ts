/**
 * Structural types for the OpenCode plugin runtime (1.19.5).
 *
 * Verified by loading a probe plugin from `.opencode/plugin/*.js`: the runtime
 * passes { client, project, worktree, directory, experimental_workspace,
 * serverUrl, $ } and calls `event` / `chat.params` hooks. Only the fields
 * AutoPilot needs are typed here. `@opencode-ai/plugin` 1.19.5 is pinned as a
 * project devDependency for SDK alignment, while these structural types keep
 * the plugin independent of the older global 1.15.0 install.
 */

export interface PluginModelRef {
  providerID: string;
  modelID: string;
}

export interface PluginModel {
  id: string;
  providerID: string;
  name?: string;
}

export interface PluginErrorData {
  message?: string;
  code?: string;
  statusCode?: number;
  status?: number;
  isRetryable?: boolean;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  providerID?: string;
}

export interface PluginError {
  name?: string;
  data?: PluginErrorData;
}

export interface PluginMessagePart {
  type: string;
  text?: string;
  tool?: string;
  state?: {
    status?: string;
    input?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface PluginSessionMessage {
  info: {
    role?: 'user' | 'assistant';
    model?: PluginModelRef;
    providerID?: string;
    modelID?: string;
    error?: PluginError;
  };
  parts: PluginMessagePart[];
}

export interface PluginEvent {
  type: string;
  properties?: {
    sessionID?: string;
    error?: PluginError;
    [key: string]: unknown;
  };
}

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface PluginClientLike {
  session: {
    fork(options: {
      path: { id: string };
      query?: { directory?: string };
    }): Promise<{ data?: { id?: string }; error?: unknown }>;

    messages(options: {
      path: { id: string };
      query?: { directory?: string };
    }): Promise<{ data?: PluginSessionMessage[]; error?: unknown }>;

    prompt(options: {
      path: { id: string };
      query?: { directory?: string };
      body: {
        model: PluginModelRef;
        parts: Array<{ type: 'text'; text: string }>;
        agent?: string;
      };
    }): Promise<{ data?: unknown; error?: unknown }>;
  };

  tui?: {
    showToast?: (options: {
      body: {
        title?: string;
        message: string;
        variant: ToastVariant;
        duration?: number;
      };
    }) => Promise<unknown>;
  };

  app?: {
    log?: (options: {
      body: {
        service: string;
        level: 'debug' | 'info' | 'warn' | 'error';
        message: string;
        extra?: Record<string, unknown>;
      };
    }) => Promise<unknown>;
  };
}

export interface PluginInputLike {
  client: PluginClientLike;
  directory: string;
  worktree?: string;
  project?: unknown;
  serverUrl?: URL;
  $?: unknown;
}

export interface PluginChatMessageInput {
  sessionID: string;
  agent?: string;
  model?: PluginModelRef;
  messageID?: string;
  variant?: string;
}

export interface PluginChatMessage {
  id?: string;
  role?: string;
}

export interface PluginChatMessageOutput {
  message?: PluginChatMessage;
  parts?: Array<{ type: string; text?: string }>;
}

export interface PluginToolContext {
  sessionID: string;
  messageID: string;
  agent: string;
  directory: string;
  worktree: string;
  abort: AbortSignal;
}

export interface PluginToolResult {
  title?: string;
  output: string;
  metadata?: Record<string, unknown>;
}

export interface PluginToolDefinition {
  description: string;
  args: Record<string, unknown>;
  execute: (
    args: Record<string, unknown>,
    context: PluginToolContext
  ) => Promise<string | PluginToolResult>;
}

export interface PluginHooks {
  event?: (input: { event: PluginEvent }) => Promise<void>;
  tool?: Record<string, PluginToolDefinition>;
  'chat.params'?: (input: {
    sessionID: string;
    agent?: string;
    model?: PluginModel;
  }) => Promise<void>;
  'chat.message'?: (
    input: PluginChatMessageInput,
    output: PluginChatMessageOutput
  ) => Promise<void>;
}

export type PluginFactory = (
  input: PluginInputLike,
  options?: Record<string, unknown>
) => Promise<PluginHooks>;
