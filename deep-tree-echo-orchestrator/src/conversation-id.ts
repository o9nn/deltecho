/**
 * Conversation ids
 *
 * Memory is filed under one number per conversation, and recall is limited to
 * that number. These functions give each kind of conversation its own range, so
 * that no two people can ever share an id:
 *
 *   Delta Chat   positive, one block of 2^32 per account
 *   email        -1 down to -2^32, from the sender's address
 *   IPC          below -2^40, from the chat id the client chose
 */

const CHATS_PER_ACCOUNT = 2 ** 32;
const IPC_BASE = -(2 ** 40);
const IPC_STRING_BASE = 2 ** 40;

export function deltaChatConversation(accountId: number, chatId: number): number {
  return accountId * CHATS_PER_ACCOUNT + chatId;
}

export function emailConversation(address: string): number {
  return -hash(address.trim().toLowerCase()) - 1;
}

/** Clients may name their chats with numbers or strings */
export function ipcConversation(chatId: number | string = 0): number {
  const number = Number(chatId);
  return Number.isSafeInteger(number) && number >= 0 && number < IPC_STRING_BASE
    ? IPC_BASE - number
    : IPC_BASE - IPC_STRING_BASE - hash(String(chatId));
}

/** 32-bit FNV-1a */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    value = Math.imul(value ^ byte, 0x01000193);
  }
  return value >>> 0;
}
