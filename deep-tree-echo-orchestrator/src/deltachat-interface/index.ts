import { getLogger } from 'deep-tree-echo-core';
import { EventEmitter } from 'events';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { openTransport, type Transport, type TransportConfig } from './transport.js';

const log = getLogger('deep-tree-echo-orchestrator/DeltaChatInterface');

/**
 * Simple JSON-RPC 2.0 client for DeltaChat RPC server
 */
class JsonRpcClient {
  private requestId: number = 0;
  private pendingRequests: Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
    }
  > = new Map();
  private sendFn: (msg: string) => void;

  constructor(sendFn: (msg: string) => void) {
    this.sendFn = sendFn;
  }

  call(method: string, params: any[] = []): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.requestId;
      const request = {
        jsonrpc: '2.0',
        id,
        method,
        params,
      };

      this.pendingRequests.set(id, { resolve, reject });
      this.sendFn(JSON.stringify(request));
    });
  }

  handleMessage(message: string): void {
    try {
      const response = JSON.parse(message);

      if (response.id !== undefined) {
        const pending = this.pendingRequests.get(response.id);
        if (pending) {
          this.pendingRequests.delete(response.id);
          if (response.error) {
            pending.reject(new Error(response.error.message || 'RPC Error'));
          } else {
            pending.resolve(response.result);
          }
        }
      }
    } catch (error) {
      log.error('Failed to parse JSON-RPC message:', error);
    }
  }

  clearPending(): void {
    for (const [, pending] of this.pendingRequests) {
      pending.reject(new Error('Connection closed'));
    }
    this.pendingRequests.clear();
  }
}

/**
 * A message, as far as the orchestrator needs it. The core sends more fields.
 */
export interface DeltaChatMessage {
  id: number;
  chatId: number;
  fromId: number;
  text: string;
  timestamp: number;
  isInfo: boolean;
  isForwarded: boolean;
  /** Sent by a program that marks its mail as automatic */
  isBot: boolean;
  hasHtml: boolean;
  viewType: string;
  file?: string | null;
  fileMime?: string | null;
  fileName?: string | null;
  subject?: string;
  overrideSenderName?: string | null;
}

/**
 * DeltaChat contact info
 */
export interface DeltaChatContact {
  id: number;
  address: string;
  name: string;
  displayName: string;
  profileImage?: string | null;
  color: string;
  isBlocked: boolean;
  isVerified: boolean;
  isBot: boolean;
}

/**
 * DeltaChat chat info
 */
export interface DeltaChatChat {
  id: number;
  name: string;
  isProtected: boolean;
  profileImage?: string | null;
  archived: boolean;
  chatType: 'Single' | 'Group' | 'Mailinglist' | 'Broadcast' | 'Unknown';
  isContactRequest: boolean;
  isSelfTalk: boolean;
  isDeviceChat: boolean;
  isUnpromoted: boolean;
  isMuted: boolean;
}

/** The core identifies chat types by number */
const CHAT_TYPES: Record<number, DeltaChatChat['chatType']> = {
  100: 'Single',
  120: 'Group',
  140: 'Mailinglist',
  160: 'Broadcast',
};

/** The contact id that stands for the account itself */
export const SELF_CONTACT_ID = 1;

/**
 * DeltaChat account info
 */
export interface DeltaChatAccount {
  id: number;
  email?: string;
  displayName?: string;
  /** Whether the account is logged in to a mail server */
  configured: boolean;
}

/**
 * DeltaChat event types
 */
export type DeltaChatEventType =
  | 'Info'
  | 'SmtpConnected'
  | 'ImapConnected'
  | 'SmtpMessageSent'
  | 'IncomingMsg'
  | 'MsgsChanged'
  | 'ReactionsChanged'
  | 'IncomingMsgBunch'
  | 'MsgDelivered'
  | 'MsgFailed'
  | 'MsgRead'
  | 'MsgDeleted'
  | 'ChatModified'
  | 'ChatEphemeralTimerModified'
  | 'ContactsChanged'
  | 'LocationChanged'
  | 'ConfigureProgress'
  | 'ImexProgress'
  | 'ImexFileWritten'
  | 'SecurejoinInviterProgress'
  | 'SecurejoinJoinerProgress'
  | 'ConnectivityChanged'
  | 'SelfavatarChanged'
  | 'ConfigSynced'
  | 'WebxdcStatusUpdate'
  | 'WebxdcInstanceDeleted'
  | 'Error'
  | 'ErrorSelfNotInGroup'
  | 'Warning';

/**
 * DeltaChat event structure
 */
export interface DeltaChatEvent {
  kind: DeltaChatEventType;
  accountId: number;
  chatId?: number;
  msgId?: number;
  contactId?: number;
  msg?: string;
  [key: string]: any;
}

/**
 * How to log in the account the orchestrator uses. Only needed once: the core
 * keeps the account in its accounts directory.
 */
export interface DeltaChatLogin {
  /** Email address and password of an existing mailbox */
  email?: string;
  password?: string;
  /** Alternatively, a chatmail setup code (`dcaccount:...`), which creates one */
  qr?: string;
  /** Name shown to other people */
  displayName?: string;
  /**
   * Further settings of the core, for mail servers that cannot be found
   * automatically, such as { mail_server: 'imap.example.org' }
   */
  settings?: Record<string, string>;
}

/**
 * Configuration for DeltaChat interface
 */
export interface DeltaChatConfig extends TransportConfig {
  /** Auto-reconnect on disconnect */
  autoReconnect?: boolean;
  /** Reconnect interval in ms */
  reconnectInterval?: number;
  /** Account to set up when none is configured yet */
  login?: DeltaChatLogin;
}

const DEFAULT_CONFIG: DeltaChatConfig = {
  timeout: 30000,
  autoReconnect: true,
  reconnectInterval: 5000,
};

/**
 * Interface to DeltaChat core via JSON-RPC
 * Provides direct access to accounts, messages, and events
 */
export class DeltaChatInterface extends EventEmitter {
  private config: DeltaChatConfig;
  private client: JsonRpcClient | null = null;
  private transport: Transport | null = null;
  private connected: boolean = false;
  private stopped: boolean = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(config: Partial<DeltaChatConfig> = {}) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Connect to the DeltaChat RPC server, log in if needed and start receiving
   */
  public async connect(): Promise<void> {
    if (this.connected) {
      log.warn('Already connected to DeltaChat');
      return;
    }

    this.stopped = false;
    log.info('Connecting to DeltaChat RPC server...');

    try {
      if (this.config.accountsPath) {
        // The server creates the directory itself, but not its parents
        mkdirSync(dirname(this.config.accountsPath), { recursive: true });
      }

      this.transport = await openTransport(this.config, {
        onLine: (line) => this.client?.handleMessage(line),
        onClose: (reason) => this.handleDisconnect(reason),
      });
      this.client = new JsonRpcClient((message) => this.transport?.send(message));
      this.connected = true;

      const info = await this.getSystemInfo();
      log.info(`Connected to DeltaChat core ${info.deltachat_core_version}`);

      // Listen first: configuring an account reports its progress as events
      void this.pollEvents();
      // Reconnecting would only repeat a rejected login, so report it and carry on
      await this.ensureAccount().catch((error) => log.error('DeltaChat login failed:', error));
      await this.call('start_io_for_all_accounts');

      this.emit('connected');
    } catch (error) {
      await this.closeTransport();
      this.scheduleReconnect();
      throw error;
    }
  }

  /**
   * Log in with the configured credentials unless an account already is
   */
  private async ensureAccount(): Promise<void> {
    const accounts = await this.getAllAccounts();
    if (accounts.some((account) => account.configured)) return;

    const { login } = this.config;
    if (!login?.qr && !(login?.email && login?.password)) {
      log.warn(
        'No DeltaChat account is configured. Set DELTACHAT_EMAIL and DELTACHAT_PASSWORD, or DELTACHAT_QR, to log in.'
      );
      return;
    }

    const accountId = accounts[0]?.id ?? ((await this.call('add_account')) as number);
    log.info(`Logging in DeltaChat account ${accountId}...`);

    if (login.qr) {
      await this.call('set_config_from_qr', [accountId, login.qr]);
    } else {
      await this.call('batch_set_config', [
        accountId,
        { addr: login.email, mail_pw: login.password, ...login.settings },
      ]);
    }
    await this.call('batch_set_config', [
      accountId,
      // `bot` accepts contact requests and marks outgoing mail as automatic
      { bot: '1', displayname: login.displayName ?? 'Deep Tree Echo' },
    ]);
    await this.call('configure', [accountId]);

    const address = await this.call('get_config', [accountId, 'addr']);
    log.info(`DeltaChat account ready: ${address}`);
  }

  /**
   * Handle a connection that ended on its own
   */
  private handleDisconnect(reason: string): void {
    const wasConnected = this.connected;
    this.connected = false;
    this.client?.clearPending();
    this.client = null;
    this.transport = null;

    if (wasConnected) {
      log.warn(`Disconnected from DeltaChat: ${reason}`);
      this.emit('disconnected');
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || !this.config.autoReconnect || this.reconnectTimer) return;

    log.info(`Will attempt reconnect in ${this.config.reconnectInterval}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((error) => log.warn('Reconnection failed:', error));
    }, this.config.reconnectInterval);
  }

  private async closeTransport(): Promise<void> {
    const { transport, client } = this;
    this.connected = false;
    this.transport = null;
    this.client = null;
    client?.clearPending();
    await transport?.close();
  }

  /**
   * Receive events for all accounts until this connection ends
   */
  private async pollEvents(): Promise<void> {
    const { client } = this;
    while (client && client === this.client) {
      try {
        const { contextId, event } = await client.call('get_next_event');
        this.handleEvent(contextId, event);
      } catch (error) {
        if (client !== this.client) return;
        log.error('Error receiving DeltaChat events:', error);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  /**
   * Handle a DeltaChat event
   */
  private handleEvent(accountId: number, event: DeltaChatEvent): void {
    log.debug(`Event on account ${accountId}: ${event.kind}`);

    // Emit the event with account ID
    this.emit('event', { ...event, accountId });

    // Emit specific event types
    switch (event.kind) {
      case 'IncomingMsg':
        this.emit('incoming_message', {
          accountId,
          chatId: event.chatId,
          msgId: event.msgId,
        });
        break;

      case 'MsgsChanged':
        this.emit('messages_changed', {
          accountId,
          chatId: event.chatId,
          msgId: event.msgId,
        });
        break;

      case 'ChatModified':
        this.emit('chat_modified', {
          accountId,
          chatId: event.chatId,
        });
        break;

      case 'ContactsChanged':
        this.emit('contacts_changed', {
          accountId,
          contactId: event.contactId,
        });
        break;

      case 'Warning':
        log.warn(`DeltaChat warning on account ${accountId}: ${event.msg}`);
        break;

      case 'Error':
        log.error(`DeltaChat error on account ${accountId}: ${event.msg}`);
        // EventEmitter throws when an 'error' has no listener
        if (this.listenerCount('error') > 0) {
          this.emit('error', { accountId, kind: event.kind, message: event.msg });
        }
        break;
    }
  }

  /**
   * Make an RPC call
   */
  private async call(method: string, params: any[] = []): Promise<any> {
    if (!this.client || !this.connected) {
      throw new Error('Not connected to DeltaChat');
    }

    return this.client.call(method, params);
  }

  /**
   * Disconnect from DeltaChat and stay disconnected
   */
  public async disconnect(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (!this.transport) return;

    log.info('Disconnecting from DeltaChat...');
    await this.closeTransport();
    log.info('Disconnected from DeltaChat');
  }

  /**
   * Check connection status
   */
  public isConnected(): boolean {
    return this.connected;
  }

  // ==========================================
  // Account Management
  // ==========================================

  /**
   * Get all accounts
   */
  public async getAllAccounts(): Promise<DeltaChatAccount[]> {
    const accountIds = (await this.call('get_all_account_ids')) as number[];

    return Promise.all(
      accountIds.map(async (id) => ({ id, ...(await this.getAccountInfo(id)) }))
    );
  }

  /**
   * Get account info
   */
  public async getAccountInfo(accountId: number): Promise<Omit<DeltaChatAccount, 'id'>> {
    const [displayName, email, configured] = await Promise.all([
      this.call('get_config', [accountId, 'displayname']),
      this.call('get_config', [accountId, 'addr']),
      this.call('is_configured', [accountId]),
    ]);
    return { displayName: displayName || undefined, email: email || undefined, configured };
  }

  /**
   * Select an account
   */
  public async selectAccount(accountId: number): Promise<void> {
    await this.call('select_account', [accountId]);
  }

  // ==========================================
  // Message Operations
  // ==========================================

  /**
   * Get a message by ID
   */
  public async getMessage(accountId: number, msgId: number): Promise<DeltaChatMessage> {
    return await this.call('get_message', [accountId, msgId]);
  }

  /**
   * Send a text message to a chat
   */
  public async sendMessage(accountId: number, chatId: number, text: string): Promise<number> {
    const msgId = await this.call('misc_send_text_message', [accountId, chatId, text]);
    log.info(`Sent message to chat ${chatId}: ${text.substring(0, 50)}...`);
    return msgId as number;
  }

  /**
   * Send a message with optional file attachment
   */
  public async sendMessageWithFile(
    accountId: number,
    chatId: number,
    text: string,
    filePath?: string,
    fileName?: string
  ): Promise<number> {
    // The core requires every field to be present
    const msgId = await this.call('send_msg', [
      accountId,
      chatId,
      {
        text,
        html: null,
        viewtype: null,
        file: filePath ?? null,
        filename: fileName ?? null,
        location: null,
        overrideSenderName: null,
        quotedMessageId: null,
        quotedText: null,
      },
    ]);
    return msgId as number;
  }

  /**
   * Get messages in a chat
   */
  public async getMessages(accountId: number, chatId: number): Promise<number[]> {
    return await this.call('get_message_ids', [accountId, chatId, false, false]);
  }

  /**
   * Mark messages as seen
   */
  public async markSeenMessages(accountId: number, msgIds: number[]): Promise<void> {
    await this.call('markseen_msgs', [accountId, msgIds]);
  }

  // ==========================================
  // Chat Operations
  // ==========================================

  /**
   * Get chat info
   */
  public async getChat(accountId: number, chatId: number): Promise<DeltaChatChat> {
    const chat = await this.call('get_basic_chat_info', [accountId, chatId]);
    return { ...chat, chatType: CHAT_TYPES[chat.chatType] ?? 'Unknown' };
  }

  /**
   * Get all chats
   */
  public async getAllChats(accountId: number): Promise<DeltaChatChat[]> {
    const chatIds: number[] = await this.call('get_chatlist_entries', [
      accountId,
      null,
      null,
      null,
    ]);
    // Special entries such as the link to archived chats have ids up to 9
    return Promise.all(chatIds.filter((id) => id > 9).map((id) => this.getChat(accountId, id)));
  }

  /**
   * Create a group chat
   */
  public async createGroupChat(
    accountId: number,
    name: string,
    protect: boolean = false
  ): Promise<number> {
    return await this.call('create_group_chat', [accountId, name, protect]);
  }

  /**
   * Create or get a 1:1 chat with a contact
   */
  public async createChatByContactId(accountId: number, contactId: number): Promise<number> {
    return await this.call('create_chat_by_contact_id', [accountId, contactId]);
  }

  /**
   * Add a contact to a group chat
   */
  public async addContactToChat(
    accountId: number,
    chatId: number,
    contactId: number
  ): Promise<void> {
    await this.call('add_contact_to_chat', [accountId, chatId, contactId]);
  }

  // ==========================================
  // Contact Operations
  // ==========================================

  /**
   * Create a contact
   */
  public async createContact(accountId: number, email: string, name?: string): Promise<number> {
    return await this.call('create_contact', [accountId, email, name || '']);
  }

  /**
   * Get contact info
   */
  public async getContact(accountId: number, contactId: number): Promise<DeltaChatContact> {
    return await this.call('get_contact', [accountId, contactId]);
  }

  /**
   * Lookup contact by email
   */
  public async lookupContactByEmail(accountId: number, email: string): Promise<number | null> {
    const contactId = await this.call('lookup_contact_id_by_addr', [accountId, email]);
    return contactId as number | null;
  }

  // ==========================================
  // Utility Methods
  // ==========================================

  /**
   * Get info about the DeltaChat core version
   */
  public async getSystemInfo(): Promise<Record<string, string>> {
    return await this.call('get_system_info', []);
  }

  /**
   * Find or create a chat for an email address
   * Returns the chat ID for sending messages
   */
  public async findOrCreateChatForEmail(
    accountId: number,
    email: string,
    name?: string
  ): Promise<number> {
    // First try to find existing contact
    let contactId = await this.lookupContactByEmail(accountId, email);

    // Create contact if not found
    if (!contactId) {
      contactId = await this.createContact(accountId, email, name);
    }

    // Create/get chat with this contact
    const chatId = await this.createChatByContactId(accountId, contactId);

    return chatId;
  }
}
