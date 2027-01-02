import type {
  Board,
  ChatCursor,
  Exchange,
  QuestKind,
  SideQuest,
  Signal,
  Source,
} from '../types'

export const KINDS: QuestKind[] = ['concept', 'skill', 'reference', 'curiosity', 'action']
export const EMPTY: Board = { turn: 0, main: null, side: [], lastNudgeTurn: 0 }

const MAX_QUESTS = 80
/** How much of each earlier message is kept. */
export const SAID_CHARS = 1000
/** Exchanges an open quest can go unmentioned before it is brought back. */
const FORGOTTEN_AFTER = { later: 2, asked: 4, spotted: 8 }

export const SYSTEM = `You track a learner's "quests" while they work with a coding assistant.
The MAIN QUEST is the goal they are trying to get done. A SIDE QUEST is a tangent: something they want to understand, keep, or do later.
They work in a main chat and open side chats from it. You get the current quests, what the user has said so far in the main chat, then ONE exchange and which chat it came from.

Return JSON only:
{
  "parts": [ { "says": string, "is": "step"|"tangent"|"later"|"other" } ],
  "main": { "goal": string, "nextStep": string, "progressed": boolean } | null,
  "newQuests": [ { "title": string, "question": string, "kind": "concept"|"skill"|"reference"|"curiosity"|"action", "origin": "asked"|"spotted", "parentId": string, "later": boolean, "answered": boolean, "takeaway": string } ],
  "settled": [ { "id": string, "how": "explained"|"dropped"|"decided"|"confirmed"|"done", "takeaway": string, "left": string } ],
  "revisited": [ string ],
  "feedback": "none"|"only"|"withMore",
  "isRelated": { [id of each quest marked "justAnswered"]: boolean }
}

parts: first split the user's message into the separate things it says or asks, in order. One sentence can hold two. "says" is that part in a few of their own words. "is" is one of:
- "later": something they want to do, look into or come back to another time, however they put it ("later", "at some point", "another day", "remind me"). It is "later" even when it belongs to the main goal.
- "step": work on the main goal now: how to make, fix, choose or set up the next piece of it, what comes next, or a problem met while doing it. If the goal is to learn a subject, moving on to its next topic; asking what one word or idea in it means is a "tangent".
- "tangent": a question they could skip and still take the next step: why something is the way it is, how something works underneath, what a word means, what a thing is or is good for, even a thing the next step uses. Also any request that has nothing to do with the main goal.
- "other": thanks, a yes or no, a fact or result they report, small talk, a test message.
Judge each part by what the user wrote, on its own, even if the answer ties two parts together. Asking what to do first, now or next is a "step", also right after a "later" part: in "I want dark mode later. What do I build first?" the question is about the main goal, not about dark mode.
In a side chat, every question is a "tangent".

main
- For a side chat exchange, return null.
- goal: the outcome the user is working towards across their messages, at most 8 words, starting with a verb. Name the thing being made, fixed or learned: "Build a tool that organises side quests", not "Improve the project".
- Judge it from ALL their messages, not just this exchange. The first messages usually say what they came for; later ones are mostly steps towards it.
- A question about how something works, how to use a tool, or what a word means is a tangent, never the goal, unless learning that is why they came. Neither is one step, such as pushing code or fixing one screen.
- The current goal is only an earlier guess, often made from fewer messages. If it is a step or a tangent by these rules, replace it. If it still fits, repeat it word for word.
- If the user moved on to different work and stayed there, or said so, the goal is the new work. One detour does not change it.
- If "goalSetByUser" is true, repeat the goal word for word.
- If their messages do not show a goal yet, return null rather than guess.
- nextStep is ONE concrete action for the user, at most 12 words.
- progressed is true only if this exchange moved the main goal forward.

newQuests
- "asked": one quest for each "tangent" part and one for each "later" part. Never one for a "step" or "other" part, and never one quest made from two parts.
- "spotted": something important the answer opened up that the user did not ask about and will likely need. At most 1, and usually none.
- Do not add the main request itself, small talk, test messages, a yes/no to the assistant, or anything already in the list (use "revisited" or "settled" with its id).
- One quest holds one thing. Two things that can be settled separately are two quests.
- title: at most 8 words, specific enough to recognise in a week. question: the full question to ask later, understandable with no other context.
- parentId: the id of the existing quest this one grew out of, else "".
- Lines starting with ">" are text the user highlighted; what follows is about that text.
- later: true for a "later" part, or if the user said to save it.
- answered: true only if this answer really explained it. An answer about HOW to save or track the question does not answer it. If later is true, answered is false.
- takeaway: when answered, what was learned in one line of at most 20 words; else "".

settled: existing open quests this exchange itself moved towards an end. Closing a quest too early is much worse than leaving it open, so when unsure, pick the weaker "how" or leave it out. "how" is one of:
- "explained": the answer gave what the quest asks for, and nothing more happened. Never for a quest about doing or checking something.
- "dropped": the user said they no longer want it.
- "decided": the user chose or agreed, but it has not been carried out. An option the assistant only suggested is not decided.
- "confirmed": the user's own message shows the quest is over for them: they put what they learned in their own words or used it correctly, or they say they did or checked the thing the quest is about. "ok", "thanks", "got it", moving on, or asking another question is NOT confirmation.
- "done": the user asked for it or agreed to it, AND the answer reports it finished. Planned, offered, started, failed, untested, or waiting on the user is NOT done. If the user said they would do or check it themselves, only "confirmed" can end it.
- left: "" when "how" covers the whole quest. When it covers only part, the part still open, at most 8 words, understandable with no other context.
- takeaway: the answer, the choice made or what was done, in one line of at most 20 words. Only what this exchange shows; never guess.

revisited: ids of existing quests that came up again with nothing settled, or that the user is still unsure about.

feedback: whether the user's message starts by reacting positively to the previous answer, such as "ok thanks", "got it", "great" or "perfect".
- "only": the whole message is that reaction. "withMore": the reaction, then something else. "none": no such reaction, or it comes with a doubt or a "but".
isRelated: for each quest marked "justAnswered", true if the user's message, leaving the reaction aside, is about that quest's topic, follows up on it or doubts the answer; false if it is about something else. When unsure, true.
Return empty arrays when nothing applies.`

const text = { type: 'string' }
const flag = { type: 'boolean' }
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})

const HOWS = ['explained', 'dropped', 'decided', 'confirmed', 'done'] as const
type How = (typeof HOWS)[number]

const FIELDS = {
  // First, so the message is taken apart before anything is made of it.
  parts: {
    type: 'array',
    items: object({ says: text, is: { type: 'string', enum: ['step', 'tangent', 'later', 'other'] } }),
  },
  main: {
    anyOf: [{ type: 'null' }, object({ goal: text, nextStep: text, progressed: flag })],
  },
  newQuests: {
    type: 'array',
    items: object({
      title: text,
      question: text,
      kind: { type: 'string', enum: KINDS },
      origin: { type: 'string', enum: ['asked', 'spotted'] },
      parentId: text,
      later: flag,
      answered: flag,
      takeaway: text,
    }),
  },
  settled: {
    type: 'array',
    items: object({ id: text, how: { type: 'string', enum: HOWS }, takeaway: text, left: text }),
  },
  revisited: { type: 'array', items: text },
  feedback: { type: 'string', enum: ['none', 'only', 'withMore'] },
}

/** Each quest just answered is a field of its own, so none can be skipped. */
export function schemaFor(board: Board) {
  const ids = board.side.filter(q => isJustAnswered(board, q)).map(q => q.id)

  return object({ ...FIELDS, ...(ids.length > 0 && { isRelated: object(Object.fromEntries(ids.map(id => [id, flag]))) }) })
}

export type Extracted = {
  main: { goal: string; nextStep: string; progressed: boolean } | null
  newQuests: {
    title: string
    question: string
    kind: QuestKind
    origin: 'asked' | 'spotted'
    parentId: string
    later: boolean
    answered: boolean
    takeaway: string
  }[]
  settled: { id: string; how: How; takeaway: string; left: string }[]
  revisited: string[]
  feedback: 'none' | 'only' | 'withMore'
  isRelated: Record<string, boolean>
}

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …` : s)
export const newId = () => Math.random().toString(36).slice(2, 8)
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** What the person typed, without what the app wrapped around it. */
export function cleanPrompt(raw: string): string {
  return raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<!-- attach -->/g, '')
    .trim()
}

/** Their messages in the main chat: the first say what they came for, the last where they are. */
function history(said: string[], current: string): string {
  const past = said.at(-1) === clip(current, SAID_CHARS) ? said.slice(0, -1) : said
  const line = (s: string) => `- ${clip(s.replace(/\s+/g, ' '), 300)}`
  if (past.length <= 20) return past.map(line).join('\n')

  return [...past.slice(0, 5).map(line), `(${past.length - 20} messages left out)`, ...past.slice(-15).map(line)].join('\n')
}

/** Thanks can only be about the answer before it, not one from long ago. */
const isJustAnswered = (board: Board, q: SideQuest) =>
  q.status !== 'done' && q.looksSettled === true && q.touchedTurn === board.turn

export function buildAsk(board: Board, x: Exchange, said: string[]): string {
  const current = {
    main: board.main && {
      goal: board.main.goal,
      nextStep: board.main.nextStep,
      goalSetByUser: board.main.isSet === true,
    },
    sideQuests: board.side.map(q => ({
      id: q.id,
      title: q.title,
      status: q.status,
      ...(q.status !== 'done' && { question: q.question, kind: q.kind, ...(q.takeaway && { settledSoFar: q.takeaway }) }),
      ...(isJustAnswered(board, q) && { justAnswered: true }),
    })),
  }
  const where = x.source.chat === 'main' ? 'the MAIN chat' : `a SIDE chat titled "${x.source.title}"`

  const before = x.source.chat === 'main' ? history(said, x.prompt) : ''
  const earlier = before && `<earlier_user_messages>\n${before}\n</earlier_user_messages>\n\n`

  return `Current quests:\n${JSON.stringify(current)}\n\n${earlier}This exchange is from ${where}.\n\n<user_message>\n${x.prompt}\n</user_message>\n\n<assistant_answer>\n${x.answer}\n</assistant_answer>`
}

export function parseReply(reply: string): Extracted | null {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    const v = JSON.parse(reply.slice(start, end + 1))
    const list = (x: unknown) => (Array.isArray(x) ? x : [])

    return {
      main: v.main?.goal ? v.main : null,
      newQuests: list(v.newQuests).filter(q => q?.title),
      settled: list(v.settled).filter(a => a?.id),
      revisited: list(v.revisited),
      feedback: v.feedback === 'only' || v.feedback === 'withMore' ? v.feedback : 'none',
      isRelated: v.isRelated ?? {},
    }
  } catch {
    return null
  }
}

export type Merged = { board: Board; added: number; resolved: number; hasProgressed: boolean }

export function merge(board: Board, x: Extracted, source: Source, now: number): Merged {
  const turn = board.turn + 1
  let main = board.main
  if (x.main && source.chat === 'main') {
    const goal = main?.isSet ? main.goal : clip(x.main.goal, 90)
    const isSame = main !== null && norm(main.goal) === norm(goal)
    main = {
      ...main,
      goal,
      nextStep: x.main.nextStep,
      waitingTurns: x.main.progressed || !isSame ? 0 : (main?.waitingTurns ?? 0) + 1,
    }
  }

  let resolved = 0
  const settled = new Map(x.settled.map(s => [s.id, s]))
  const again = new Set(x.revisited)
  const fresh = { touchedTurn: turn, isByHabit: false }
  const side: SideQuest[] = board.side.map(q => {
    const news = settled.get(q.id)
    if (news && q.status !== 'done') {
      const { takeaway } = news
      const left = news.left?.trim()
      // An answer or a choice alone never closes a quest; follow-through does.
      const isFirm = news.how === 'done' || news.how === 'confirmed'
      const looksSettled = !left && (news.how === 'explained' || news.how === 'dropped')
      const signal = looksSettled || isFirm ? (news.how as Signal) : 'none'
      if (!isFirm) return { ...q, ...fresh, takeaway, looksSettled, signal, isThanked: false }
      // Half settled: the quest shrinks to what is still open.
      if (left) return { ...q, ...fresh, title: clip(left, 90), question: left, takeaway, looksSettled: false, signal: 'none' }
      resolved++

      return { ...q, ...fresh, status: 'done', takeaway, signal, answeredIn: source }
    }

    if (!again.has(q.id) && isJustAnswered(board, q)) {
      if (x.feedback === 'only') return { ...q, isThanked: true, touchedTurn: turn }
      // Happy with the answer and on to something else: they are past it.
      if ((x.feedback === 'withMore' || q.isThanked) && x.isRelated[q.id] === false) {
        resolved++

        return { ...q, ...fresh, status: 'done', signal: 'thanked' }
      }
    }

    return again.has(q.id) ? { ...q, ...fresh, looksSettled: false, isThanked: false, signal: 'none' } : q
  })

  let added = 0
  let spotted = 0
  for (const n of x.newQuests.slice(0, 8)) {
    const known = side.findIndex(q => norm(q.title) === norm(n.title))
    if (known >= 0) {
      side[known] = { ...side[known]!, touchedTurn: turn }
      continue
    }
    if (n.origin === 'spotted' && ++spotted > 1) continue
    const looksSettled = n.answered && !n.later
    side.push({
      id: newId(),
      title: clip(n.title, 90),
      question: clip(n.question || n.title, 500),
      kind: KINDS.includes(n.kind) ? n.kind : 'curiosity',
      status: 'open',
      origin: n.origin === 'spotted' ? 'spotted' : 'asked',
      isLater: n.later,
      source,
      ...(side.some(q => q.id === n.parentId) && { parentId: n.parentId }),
      ...(looksSettled && { takeaway: n.takeaway, looksSettled, signal: 'explained' as const }),
      createdAt: now,
      touchedTurn: turn,
    })
    added++
  }

  return {
    board: { ...board, turn, main, side: trim(side) },
    added,
    resolved,
    hasProgressed: source.chat === 'main' && x.main?.progressed === true,
  }
}

/** Past the limit, the oldest finished quests go first; open ones never do. */
function trim(side: SideQuest[]): SideQuest[] {
  let extra = side.length - MAX_QUESTS

  return extra <= 0 ? side : side.filter(q => q.status !== 'done' || extra-- <= 0)
}

/** When the model could not be reached: keep the question itself, unsorted. */
export function keepRaw(board: Board, x: Exchange, now: number): Board {
  const own = x.prompt.split('\n').filter(l => l.trim() && !l.startsWith('>')).join(' ')
  const quest: SideQuest = {
    id: newId(),
    title: clip(own || x.prompt, 70),
    question: clip(x.prompt, 500),
    kind: 'curiosity',
    status: 'open',
    origin: 'asked',
    isLater: false,
    source: x.source,
    createdAt: now,
    touchedTurn: board.turn + 1,
  }

  return { ...board, turn: board.turn + 1, side: trim([...board.side, quest]) }
}

/** The open quests nobody has mentioned for a while, the most wanted first. */
export function forgotten(board: Board): SideQuest[] {
  const rank = (q: SideQuest) => (q.isLater ? 'later' : q.origin === 'spotted' ? 'spotted' : 'asked')
  const order = { later: 0, asked: 1, spotted: 2 }

  return board.side
    .filter(q => q.status === 'open' && !q.looksSettled && board.turn - q.touchedTurn >= FORGOTTEN_AFTER[rank(q)])
    .sort((a, b) => order[rank(a)] - order[rank(b)] || a.touchedTurn - b.touchedTurn)
}

const SESSION_ID = /"sessionId":"([0-9a-f-]{36})"/

/** The session a transcript's first rows belong to: a fork's are its parent's. */
export const headSession = (head: string) => SESSION_ID.exec(head)?.[1]

export const isSideTitle = (title: string) => /^(btw:|side chat$)/i.test(title)
const shortTitle = (title: string) => title.replace(/^btw:\s*/i, '')

function rowText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''

  return content
    .filter(b => b?.type === 'text')
    .map(b => String(b.text))
    .join('\n')
}

/** What the person typed in a transcript row, or '' where it is not theirs. */
function humanText(row: {
  type?: string
  isMeta?: boolean
  isSidechain?: boolean
  isCompactSummary?: boolean
  origin?: { kind?: string }
  message?: { content?: unknown }
}): string {
  if (row.type !== 'user' || row.isMeta || row.isSidechain || row.isCompactSummary) return ''
  if ((row.origin?.kind ?? 'human') !== 'human') return ''
  const said = cleanPrompt(rowText(row.message?.content))

  return said.startsWith('<') ? '' : said
}

/** Everything the person said in these whole transcript lines, oldest first. */
export function readSaid(lines: string[]): string[] {
  return lines.flatMap(line => {
    if (!line.includes('"type":"user"')) return []
    try {
      const said = humanText(JSON.parse(line))

      return said ? [clip(said, SAID_CHARS)] : []
    } catch {
      return []
    }
  })
}

/** Reads whole transcript lines on from a cursor: finished exchanges come out. */
export function readRows(cursor: ChatCursor, lines: string[]) {
  const next = { ...cursor }
  const exchanges: Omit<Exchange, 'attempts'>[] = []

  for (const line of lines) {
    const owner = SESSION_ID.exec(line)?.[1]
    if (owner === undefined) continue
    if (owner !== next.id) {
      next.parent = owner
      continue
    }
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.type === 'custom-title' && row.customTitle) {
      next.isSide ||= isSideTitle(row.customTitle)
      next.title = shortTitle(row.customTitle)
    }
    if (row.isMeta || row.isSidechain) continue
    const said = humanText(row)
    if (said) next.prompt = clip(next.prompt ? `${next.prompt}\n\n${said}` : said, 4000)
    if (row.type === 'assistant' && row.message?.stop_reason === 'end_turn') {
      const answer = rowText(row.message.content).trim()
      if (answer && next.prompt) {
        exchanges.push({
          prompt: next.prompt,
          answer: clip(answer, 8000),
          source: { chat: 'side', id: next.id, title: next.title },
        })
        next.prompt = ''
      }
    }
  }

  return { cursor: next, exchanges }
}
