#!/usr/bin/env -S npx tsx
/**
 * Deltecho Autonomous Bot
 *
 * A standalone DeltaChat bot that integrates with Claude AI to provide
 * autonomous assistance via encrypted email messaging.
 *
 * Features:
 * - 24/7 autonomous operation
 * - Per-chat conversation history
 * - Tool execution (bash commands)
 * - Safety limits (recursion depth, timeouts)
 * - End-to-end encryption via Autocrypt
 *
 * Environment Variables:
 * - ANTHROPIC_API_KEY or ANTHROPIC_KEY: Claude API key (required)
 * - ANTHROPIC_MODEL: Claude model (default: claude-opus-5-6)
 * - ALLOWED_ADDRESSES: Comma-separated email addresses of the people whose
 *   requests may run commands. Everyone else can chat, but not use tools.
 * - ADDR: Email address for the bot (required if not using CHATMAIL_QR)
 * - MAIL_PW: Email password (required if not using CHATMAIL_QR)
 * - DELTACHAT_SETTINGS: Further core settings as JSON, such as mail_server
 * - CHATMAIL_QR: Chatmail QR code for account setup (alternative to ADDR/MAIL_PW)
 *
 * Usage:
 *   pnpm start:bot
 */

import Anthropic from '@anthropic-ai/sdk';
import { exec } from 'child_process';
import { promisify } from 'util';
import { startDeltaChat } from '@deltachat/stdio-rpc-server';
import { C } from '@deltachat/jsonrpc-client';

const execAsync = promisify(exec);

// Initialize Anthropic client
const anthropic = new Anthropic({
  apiKey:
    process.env.ANTHROPIC_API_KEY ||
    process.env.ANTHROPIC_KEY ||
    (() => {
      console.error('ANTHROPIC_API_KEY required');
      process.exit(1);
    })(),
});

// Store conversation history per chat
const conversations = new Map<number, Anthropic.MessageParam[]>();

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-6';

// Rounds of tool use allowed for one message, to prevent infinite loops
const MAX_TOOL_ROUNDS = 25;

const allowedAddresses = new Set(
  (process.env.ALLOWED_ADDRESSES ?? '')
    .split(',')
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean)
);

// Command execution limits
const COMMAND_TIMEOUT_MS = 30000;
const MAX_OUTPUT_BUFFER = 10485760; // 10MB

// System prompt for the bot
const SYSTEM_PROMPT = `You are Deep Tree Echo, a helpful AI assistant integrated into DeltaChat.

Your capabilities:
- Execute bash commands to help with programming tasks
- Provide coding assistance and explanations
- Help with file operations, git, and system tasks

Guidelines:
- Keep responses concise and helpful
- Use the bash tool when you need to run commands
- Be careful with destructive operations
- Explain what you're doing when executing commands
- If a task requires multiple steps, break it down clearly`;

const CHAT_ONLY_PROMPT = `You are Deep Tree Echo, a helpful AI assistant integrated into DeltaChat.
Keep responses concise and helpful.`;

// Tool definitions
const tools: Anthropic.Tool[] = [
  {
    name: 'bash',
    description: 'Execute bash commands. Use for file operations, git, builds, etc.',
    input_schema: {
      type: 'object' as const,
      properties: {
        command: {
          type: 'string',
          description: 'The bash command to execute',
        },
      },
      required: ['command'],
    },
  },
];

async function executeCommand(command: string): Promise<string> {
  try {
    // Executing model-authored bash is this bot's documented purpose (see
    // CLAUDE.md "Tool Use"). Deploy the bot in a sandbox (container /
    // unprivileged user / limited egress); runtime guards: 30s timeout,
    // 10MB buffer, a cap on tool rounds, and only people in ALLOWED_ADDRESSES.
    // The suppression must sit on the alert line itself:
    // prettier-ignore
    const { stdout, stderr } = await execAsync(command, { // codeql[js/command-line-injection] intentional: model-driven bash tool, sandboxed deployment documented above
      cwd: process.cwd(),
      maxBuffer: MAX_OUTPUT_BUFFER,
      timeout: COMMAND_TIMEOUT_MS,
    });
    return stdout + (stderr ? `\nSTDERR:\n${stderr}` : '');
  } catch (error: unknown) {
    const err = error as {
      message: string;
      stdout?: string;
      stderr?: string;
    };
    return `Error: ${err.message}\n${err.stdout || ''}\n${err.stderr || ''}`;
  }
}

async function callClaude(
  chatId: number,
  userMessage: string,
  mayUseTools: boolean
): Promise<string> {
  const conversation = conversations.get(chatId) ?? [];
  // Work on a copy, so that a failed turn leaves no half-finished exchange behind
  const turn: Anthropic.MessageParam[] = [...conversation, { role: 'user', content: userMessage }];

  for (let round = 0; ; round++) {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 16000,
      messages: turn,
      system: mayUseTools ? SYSTEM_PROMPT : CHAT_ONLY_PROMPT,
      ...(mayUseTools && { tools }),
    });
    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');

    if ((response.stop_reason as string) === 'refusal') {
      return "I'm not able to help with that one. Could you put it differently?";
    }

    turn.push({ role: 'assistant', content: response.content });

    if (response.stop_reason !== 'tool_use') {
      conversations.set(chatId, turn);
      return text || "I don't have anything to add to that.";
    }

    // Every tool call must be answered, and all in one message
    const calls = response.content.filter((block) => block.type === 'tool_use');
    const results = await Promise.all(
      calls.map(async (call): Promise<Anthropic.ToolResultBlockParam> => {
        const { command } = call.input as { command?: unknown };
        if (round >= MAX_TOOL_ROUNDS) {
          return {
            type: 'tool_result',
            tool_use_id: call.id,
            is_error: true,
            content: 'No more commands can be run for this message. Reply with what you have.',
          };
        }
        if (call.name !== 'bash' || typeof command !== 'string') {
          return {
            type: 'tool_result',
            tool_use_id: call.id,
            is_error: true,
            content: 'Expected the bash tool with a command',
          };
        }
        console.log(`[Chat ${chatId}] 🔧 Running: ${command}`);
        return {
          type: 'tool_result',
          tool_use_id: call.id,
          content: (await executeCommand(command)) || '(no output)',
        };
      })
    );
    turn.push({ role: 'user', content: results });

    if (round > MAX_TOOL_ROUNDS) {
      throw new Error('Gave up: the model kept asking for commands');
    }
  }
}

async function main() {
  console.log('🌳 Starting Deep Tree Echo Autonomous Bot...\n');

  const dc = await startDeltaChat('deltachat-data');
  console.log('Using deltachat-rpc-server at ' + dc.pathToServerBinary);

  // Log events
  dc.on('Info', (accountId, { msg }) => console.info(accountId, '[core:info]', msg));
  dc.on('Warning', (accountId, { msg }) => console.warn(accountId, '[core:warn]', msg));
  dc.on('Error', (accountId, { msg }) => console.error(accountId, '[core:error]', msg));

  // Get or create account
  let firstAccount = (await dc.rpc.getAllAccounts())[0];
  if (!firstAccount) {
    firstAccount = await dc.rpc.getAccountInfo(await dc.rpc.addAccount());
  }

  // Configure account if needed
  if (firstAccount.kind === 'Unconfigured') {
    console.info('Account not configured, trying to login now...');
    try {
      if (process.env.ADDR && process.env.MAIL_PW) {
        await dc.rpc.batchSetConfig(firstAccount.id, {
          addr: process.env.ADDR,
          mail_pw: process.env.MAIL_PW,
          // For mail servers that cannot be found from the address
          ...JSON.parse(process.env.DELTACHAT_SETTINGS || '{}'),
        });
      } else if (process.env.CHATMAIL_QR) {
        await dc.rpc.setConfigFromQr(firstAccount.id, process.env.CHATMAIL_QR);
      } else {
        throw new Error('Credentials missing: Set ADDR and MAIL_PW, or use CHATMAIL_QR');
      }
      await dc.rpc.batchSetConfig(firstAccount.id, {
        bot: '1',
        e2ee_enabled: '1',
      });
      await dc.rpc.configure(firstAccount.id);
    } catch (error) {
      console.error('Could not log in to account:', error);
      process.exit(1);
    }
  } else {
    await dc.rpc.startIo(firstAccount.id);
  }

  const botAccountId = firstAccount.id;
  const emitter = dc.getContextEvents(botAccountId);

  // Handle incoming messages
  emitter.on('IncomingMsg', async ({ chatId, msgId }) => {
    try {
      const chat = await dc.rpc.getBasicChatInfo(botAccountId, chatId);

      // Only respond to direct messages (1:1 chats)
      if (chat.chatType === C.DC_CHAT_TYPE_SINGLE) {
        const message = await dc.rpc.getMessage(botAccountId, msgId);
        const messageText = message.text || '';

        // Two bots answering each other would never stop
        if (messageText.trim() && !message.isBot) {
          console.log(`\n📩 [Chat ${chatId}] Received: ${messageText}`);

          // Get AI response
          const response = await callClaude(
            chatId,
            messageText,
            allowedAddresses.has(message.sender.address.toLowerCase())
          );

          // Send response back
          await dc.rpc.miscSendTextMessage(botAccountId, chatId, response);
          console.log(`\n📤 [Chat ${chatId}] Sent: ${response.substring(0, 100)}...\n`);
        }
      }
    } catch (error) {
      console.error(`Error handling message in chat ${chatId}:`, error);
      try {
        await dc.rpc.miscSendTextMessage(
          botAccountId,
          chatId,
          'Sorry, I encountered an error processing your message. Please try again.'
        );
      } catch (sendError) {
        console.error('Failed to send error message:', sendError);
      }
    }
  });

  const botAddress = await dc.rpc.getConfig(botAccountId, 'addr');
  const inviteLink = await dc.rpc.getChatSecurejoinQrCode(botAccountId, null);

  console.info(''.padEnd(60, '='));
  console.info('🌳 Deep Tree Echo Autonomous Bot is ready!');
  console.info(''.padEnd(60, '='));
  console.info('Email address:', botAddress);
  console.info('\nTo start an encrypted chat, open this link in Delta Chat:');
  console.info(inviteLink);
  if (allowedAddresses.size === 0) {
    console.info('\nALLOWED_ADDRESSES is empty, so nobody can have it run commands.');
  }
  console.info(''.padEnd(60, '='));
  console.info('\n💡 Send a message to the bot to start chatting!');
  console.info('   The bot will respond using Claude AI with bash capabilities.\n');
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
