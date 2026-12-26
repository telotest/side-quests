export type QuestKind = 'concept' | 'skill' | 'reference' | 'curiosity' | 'action'
export type QuestStatus = 'open' | 'parked' | 'done'

/** How a quest last seemed to end; `none` when nothing pointed to an end. */
export type Signal = 'none' | 'explained' | 'dropped' | 'thanked' | 'confirmed' | 'done'

/** Where a question was asked or answered: the main chat, or one side chat. */
export type Source = { chat: 'main' } | { chat: 'side'; id: string; title: string }

export type SideQuest = {
  id: string
  title: string
  /** The question to ask when coming back to it. */
  question: string
  kind: QuestKind
  status: QuestStatus
  /** `asked` by the person, `spotted` in an answer, `added` by command. */
  origin: 'asked' | 'spotted' | 'added'
  /** The person said they would come back to it. */
  isLater: boolean
  source: Source
  parentId?: string
  /** What was learned, decided or done; on an open quest, the part settled so far. */
  takeaway?: string
  /** Answered or dropped in passing: still open, but not brought back. */
  looksSettled?: boolean
  /** The person was happy with the answer; the next message shows if they are past it. */
  isThanked?: boolean
  signal?: Signal
  /** Closed with the circle, not by the mod. */
  isByHand?: boolean
  /** Closed or left open because of what this person did with ones like it. */
  isByHabit?: boolean
  answeredIn?: Source
  createdAt: number
  /** The exchange count when it last came up or was snoozed. */
  touchedTurn: number
}

/** One quest closed or reopened by hand: what the mod learns from. */
export type Click = {
  questId: string
  did: 'closed' | 'reopened'
  title: string
  kind: QuestKind
  takeaway?: string
  signal: Signal
  origin: SideQuest['origin']
  isLater: boolean
  /** Exchanges since it last came up, and hours since it was saved. */
  quietTurns: number
  hoursOpen: number
  at: number
}

export type MainQuest = {
  goal: string
  nextStep: string
  waitingTurns: number
  /** The person wrote the goal, so it is never guessed over. */
  isSet?: boolean
}

export type Board = {
  turn: number
  main: MainQuest | null
  side: SideQuest[]
  /** Unused since v0.4; kept so boards saved before it still load. */
  lastNudgeTurn: number
}

/** One question and its answer, waiting to be read for quests. */
export type Exchange = {
  prompt: string
  answer: string
  source: Source
  attempts: number
}

/** How far a side chat's transcript has been read. */
export type ChatCursor = {
  id: string
  title: string
  isSide: boolean
  parent: string
  offset: number
  prompt: string
}

/** An open quest another session of this folder left behind. */
export type Leftover = { sessionId: string; quest: SideQuest }

/** What the person has opened in the pane, and the change they can still undo. */
export type View = {
  openId: string
  folds: string[]
  undo: { text: string; quest: SideQuest; index: number } | null
}

/** What v0.1 stored, read once to carry it over. */
export type OldQuests = {
  main: MainQuest | null
  side: {
    id: string
    title: string
    kind: QuestKind
    status: QuestStatus
    takeaway?: string
  }[]
  isUpdating: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'side-quests': {
      quests: Shaped<OldQuests>
      board: Shaped<Board>
      queue: Shaped<Exchange[]>
      chats: Shaped<ChatCursor[]>
      leftovers: Shaped<Leftover[]>
      view: Shaped<View>
      isOff: Shaped<boolean>
      isPaneOpen: Shaped<boolean>
    }
  }
}
