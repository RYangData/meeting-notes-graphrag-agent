"use client";

import { useCallback, useEffect, useState } from "react";
import type { Message } from "ai";

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
}

const KEY = "meeting-agent-chats-v1";

function load(): Conversation[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

/** Multi-conversation store persisted to localStorage. Keeps a list of chats,
 *  tracks the active one, and exposes new/select/delete/save helpers. */
export function useChats() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const loaded = load();
    setConversations(loaded);
    setActiveId(loaded[0]?.id ?? null);
  }, []);

  const persist = useCallback((next: Conversation[]) => {
    setConversations(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  }, []);

  const newChat = useCallback(() => {
    const id = crypto.randomUUID();
    const conv: Conversation = { id, title: "New chat", messages: [], updatedAt: Date.now() };
    persist([conv, ...conversations]);
    setActiveId(id);
    return id;
  }, [conversations, persist]);

  const selectChat = useCallback((id: string) => setActiveId(id), []);

  const deleteChat = useCallback(
    (id: string) => {
      const next = conversations.filter((c) => c.id !== id);
      persist(next);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
    },
    [conversations, activeId, persist],
  );

  /** Save messages for a chat; derive a title from the first user message. */
  const saveMessages = useCallback(
    (id: string, messages: Message[]) => {
      const next = conversations.map((c) => {
        if (c.id !== id) return c;
        const firstUser = messages.find((m) => m.role === "user");
        const title =
          c.title === "New chat" && firstUser
            ? firstUser.content.slice(0, 48) + (firstUser.content.length > 48 ? "…" : "")
            : c.title;
        return { ...c, messages, title, updatedAt: Date.now() };
      });
      persist(next);
    },
    [conversations, persist],
  );

  const active = conversations.find((c) => c.id === activeId) ?? null;
  return { conversations, active, activeId, newChat, selectChat, deleteChat, saveMessages };
}
