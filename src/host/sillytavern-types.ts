export interface STCharacterData {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  alternate_greetings?: string[];
  system_prompt?: string;
  post_history_instructions?: string;
  mes_example?: string;
  creator_notes?: string;
  tags?: string[];
  creator?: string;
  character_version?: string;
  extensions?: {
    world?: string;
    regex_scripts?: STRegexScript[];
    [key: string]: unknown;
  };
  character_book?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface STCharacter {
  avatar: string;
  name: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  creatorcomment?: string;
  tags?: string[];
  chat?: string;
  create_date?: number | string;
  data?: STCharacterData;
  [key: string]: unknown;
}

export interface STWorldInfoEntry {
  uid: number;
  key?: string[];
  keysecondary?: string[];
  comment?: string;
  content?: string;
  constant?: boolean;
  selective?: boolean;
  selectiveLogic?: number;
  order?: number;
  position?: number;
  disable?: boolean;
  caseSensitive?: boolean | null;
  depth?: number;
  probability?: number;
  useProbability?: boolean;
  excludeRecursion?: boolean;
  preventRecursion?: boolean;
  role?: number | null;
  [key: string]: unknown;
}

export interface STWorldInfo {
  entries: Record<string, STWorldInfoEntry>;
  [key: string]: unknown;
}

export interface STRegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings?: string[];
  placement?: number[];
  disabled?: boolean;
  markdownOnly?: boolean;
  promptOnly?: boolean;
  runOnEdit?: boolean;
  substituteRegex?: number;
  minDepth?: number | null;
  maxDepth?: number | null;
  [key: string]: unknown;
}

export interface STChatMessage {
  name: string;
  is_user: boolean;
  is_system?: boolean;
  mes: string;
  send_date?: string | number;
  swipes?: string[];
  swipe_id?: number;
  extra?: {
    reasoning?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface STConnectionProfile {
  id: string;
  name: string;
  api?: string;
  model?: string;
  "custom-url"?: string;
  "proxy-preset"?: string;
  "secret-id"?: string;
  preset?: string;
  [key: string]: unknown;
}

export interface STPresetManager {
  getAllPresets?(): string[];
  getSelectedPresetName?(): string;
  getPresetList?(): { presets?: Record<string, unknown>; preset_names?: Record<string, number> };
  getCompletionPresetByName?(name: string): Record<string, unknown> | undefined;
  savePreset?(name: string, settings?: Record<string, unknown>, opts?: { skipUpdate?: boolean }): Promise<void>;
  deletePreset?(name: string): Promise<boolean | void>;
  selectPreset?(name: string): Promise<void> | void;
}

export interface STContext {
  characters: STCharacter[];
  characterId?: number | string;
  groupId?: string | null;
  groups?: Array<{ id: string; name: string; members: string[]; chat_id?: string }>;
  chat: STChatMessage[];
  chatId?: string;
  getCurrentChatId?(): string;
  chatMetadata?: {
    variables?: Record<string, string>;
    regex_scripts?: STRegexScript[];
    [key: string]: unknown;
  };
  name1?: string;
  name2?: string;
  userAvatar?: string;
  setUserAvatar?(avatar: string): Promise<void> | void;
  mainApi?: string;
  onlineStatus?: string;
  worldNames?: string[];
  world_names?: string[];
  worldInfo?: {
    globalSelect?: string[];
    [key: string]: unknown;
  };
  loadWorldInfo?(name: string): Promise<STWorldInfo | null>;
  saveWorldInfo?(name: string, data: STWorldInfo, immediately?: boolean): Promise<void>;
  createNewWorldInfo?(name: string, options?: { interactive?: boolean }): Promise<boolean>;
  deleteWorldInfo?(name: string): Promise<boolean>;
  extensionSettings: {
    regex?: STRegexScript[];
    world_info?: {
      globalSelect?: string[];
      [key: string]: unknown;
    };
    sd?: {
      source?: string;
      model?: string;
      steps?: number;
      cfg_scale?: number;
      width?: number;
      height?: number;
      sampler?: string;
      scheduler?: string;
      style?: string;
      prompt_prefix?: string;
      negative_prefix?: string;
      [key: string]: unknown;
    };
    connectionManager?: {
      selectedProfile?: string;
      profiles?: STConnectionProfile[];
    };
    variables?: {
      global?: Record<string, string>;
    };
    [key: string]: unknown;
  };
  powerUserSettings?: {
    personas?: Record<string, string>;
    persona_descriptions?: Record<
      string,
      {
        title?: string;
        description?: string;
        position?: number;
        depth?: number;
        role?: number;
        lorebook?: string;
      }
    >;
    [key: string]: unknown;
  };
  chatCompletionSettings?: Record<string, unknown>;
  textCompletionSettings?: Record<string, unknown>;
  getPresetManager?(api?: string): STPresetManager | null;
  ConnectionManagerRequestService?: {
    sendRequest(
      profileId: string,
      prompt: unknown,
      maxTokens: number,
      custom?: Record<string, unknown>,
      overridePayload?: Record<string, unknown>,
    ): Promise<unknown>;
  };
  ChatCompletionService?: {
    createRequestData?(custom?: Record<string, unknown>): Record<string, unknown>;
    sendRequest?(data: Record<string, unknown>, extractData?: boolean, signal?: AbortSignal): Promise<unknown>;
    processRequest?(custom?: Record<string, unknown>, options?: Record<string, unknown>, extractData?: boolean): Promise<unknown>;
  };
  generateRaw?(options: {
    prompt: string | Array<{ role: string; content: unknown }>;
    systemPrompt?: string;
    prefill?: string;
    responseLength?: number;
  }): Promise<string>;
  getRequestHeaders?(): Record<string, string>;
  getCharacters?(): Promise<void>;
  saveCharacterDebounced?(): void;
  writeExtensionField?(characterId: number, key: string, value: unknown): Promise<void>;
  saveChat?(): Promise<void>;
  saveChatConditional?(): Promise<void>;
  saveMetadata?(): Promise<void>;
  saveSettingsDebounced?(): void;
  reloadCurrentChat?(): Promise<void>;
  updateMessageBlock?(messageId: number, message: STChatMessage): void;
  getTokenCountAsync?(text: string): Promise<number>;
  getTokenCount?(text: string): number;
  substituteParams?(text: string): string;
  registerMacro?(key: string, fn: (...args: unknown[]) => string, description?: string): void;
  unregisterMacro?(key: string): void;
  eventSource?: {
    on(event: string, listener: (...args: unknown[]) => void): void;
    removeListener?(event: string, listener: (...args: unknown[]) => void): void;
    emit?(event: string, ...args: unknown[]): void;
  };
  eventTypes?: Record<string, string>;
  event_types?: Record<string, string>;
  registerSlashCommand?(
    command: string,
    callback: (...args: unknown[]) => unknown,
    aliases?: string[],
    helpString?: string,
  ): void;
  SlashCommandParser?: {
    addCommandObject?(def: Record<string, unknown>): void;
  };
}

declare global {
  interface Window {
    SillyTavern?: {
      getContext(): STContext;
    };
  }
}
