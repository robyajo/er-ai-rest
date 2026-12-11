export type ProviderType = 'agy' | 'llamacpp' | 'llama' | 'hermes' | 'router' | 'auto';

export interface ChatRequest {
  prompt: string;
  messages?: OpenAIMessage[];
  chat_template_kwargs?: Record<string, any>;
  conversation_id?: string;
  session_id?: string;
  model?: string;
  provider?: ProviderType;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  mode?: 'accept-edits' | 'auto' | 'plan';
  dangerously_skip_permissions?: boolean;
  stream?: boolean;
  cwd?: string;
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stop?: string | string[];
  use_hermes_memory?: boolean;
  use_cache?: boolean;
  [key: string]: any;
}

export interface ChatResponse {
  success: boolean;
  conversation_id?: string;
  response: string;
  duration_seconds?: number;
  num_turns?: number;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    thinking_tokens?: number;
    cache_read_tokens?: number;
    total_tokens: number;
  };
  error?: string;
  provider?: string;
  cached?: boolean;
  memory_applied?: boolean;
}

export interface AgyStreamEvent {
  event: 'init' | 'step_update' | 'result';
  conversation_id?: string;
  init?: {
    cwd: string;
    tools: string[];
    permission_mode: string;
  };
  step_update?: {
    conversation_id: string;
    step_index: number;
    state: string;
    step_type: string;
    text_delta?: string;
    duration_seconds?: number;
    usage?: Record<string, number>;
  };
  result?: {
    conversation_id: string;
    status: string;
    response: string;
    duration_seconds: number;
    num_turns: number;
    usage: Record<string, number>;
  };
}

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  reasoning_content?: string;
  name?: string;
}

export interface OpenAIChatRequest {
  model?: string;
  messages: OpenAIMessage[];
  chat_template_kwargs?: Record<string, any>;
  conversation_id?: string;
  session_id?: string;
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stop?: string | string[];
  presence_penalty?: number;
  frequency_penalty?: number;
  provider?: ProviderType;
  use_hermes_memory?: boolean;
  use_cache?: boolean;
  [key: string]: any;
}

export interface OpenAICompletionRequest {
  model?: string;
  prompt: string | string[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stop?: string | string[];
  presence_penalty?: number;
  frequency_penalty?: number;
  provider?: ProviderType;
  [key: string]: any;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: 'agy' | 'llamacpp' | 'hermes' | 'router';
  description?: string;
}

export type AuthScope = 'all' | 'agy' | 'llamacpp' | 'hermes' | 'router';

export interface AuthResult {
  authenticated: boolean;
  scope?: AuthScope;
  error?: string;
  statusCode?: 401 | 403;
}

export type HermesMemorySource = 'hermes_files' | 'neon_db' | 'hybrid';

export interface HermesConfig {
  id: string;
  enabled: boolean;
  memory_enabled: boolean;
  conversation_memory_enabled: boolean;
  hermes_provider_enabled: boolean;
  hermes_home: string;
  hermes_bin: string;
  hermes_api_url: string | null;
  hermes_api_key_configured: boolean;
  hermes_api_key_preview: string | null;
  hermes_model: string | null;
  memory_source: HermesMemorySource;
  auto_sync_hermes_memory: boolean;
  sync_write_to_hermes: boolean;
  response_cache_enabled: boolean;
  response_cache_ttl_seconds: number;
  max_history_messages: number;
  memory_max_chars: number;
  system_prompt_prefix: string | null;
  updated_at: string;
}

export interface HermesConfigUpdate {
  enabled?: boolean;
  memory_enabled?: boolean;
  conversation_memory_enabled?: boolean;
  hermes_provider_enabled?: boolean;
  hermes_home?: string;
  hermes_bin?: string;
  hermes_api_url?: string | null;
  hermes_api_key?: string | null;
  hermes_model?: string | null;
  memory_source?: HermesMemorySource;
  auto_sync_hermes_memory?: boolean;
  sync_write_to_hermes?: boolean;
  response_cache_enabled?: boolean;
  response_cache_ttl_seconds?: number;
  max_history_messages?: number;
  memory_max_chars?: number;
  system_prompt_prefix?: string | null;
}
