import { CHAT_MODELS, DEFAULT_CHAT_MODEL } from "@/features/chat/config";

interface ChatModelSource {
  readonly chat: { readonly model: string } | null;
  readonly messages: readonly { readonly role: string; readonly model: string | null }[];
}

/**
 * The model to preselect when a chat is opened: the one saved on the chat, or
 * else the one that wrote its latest reply. Older chats were all saved with a
 * model that is no longer in the picker, so only the reply says what was used.
 */
export function initialChatModel({ chat, messages }: ChatModelSource): string {
  const lastReply = messages.findLast((m) => m.role === "assistant" && m.model);
  const candidates = [chat?.model, lastReply?.model];
  return (
    candidates.find((id) => CHAT_MODELS.some((option) => option.id === id)) ?? DEFAULT_CHAT_MODEL
  );
}
