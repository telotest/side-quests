import type { Board, Click, Signal, SideQuest } from '../types'

/** Clicks kept, on this computer only. */
export const MAX_CLICKS = 100
/** Earlier clicks shown to the model with a quest it has to judge. */
const SHOWN = 12
/** Closing on habit takes this many closes, and this many for every reopen. */
const MIN_CLOSES = 3

const isTask = (q: { kind: string }) => q.kind === 'action'

/** Clicks teach only about quests of the same sort that ended the same way. */
const alike = (clicks: Click[], q: SideQuest) =>
  clicks.filter(c => c.signal === (q.signal ?? 'none') && isTask(c) === isTask(q))

export function tally(clicks: Click[]) {
  const reopened = clicks.filter(c => c.did === 'reopened').length

  return { closed: clicks.length - reopened, reopened }
}

export type Lean = 'close' | 'leaveOpen' | 'none'

/** What the clicks say on their own. A reopen weighs three times a close. */
export function leanOf(clicks: Click[]): Lean {
  const { closed, reopened } = tally(clicks)
  if (closed >= MIN_CLOSES && closed >= MIN_CLOSES * reopened) return 'close'

  return reopened > 0 ? 'leaveOpen' : 'none'
}

export type Doubt = { quest: SideQuest; lean: 'close' | 'leaveOpen'; past: Click[] }

/** Quests the rules just left open or just closed, where this person's clicks say otherwise. */
export function doubts(before: Board, after: Board, clicks: Click[]): Doubt[] {
  const old = new Map(before.side.map(q => [q.id, q]))

  return after.side.flatMap(quest => {
    const was = old.get(quest.id)
    const past = alike(clicks, quest)
    const lean = leanOf(past)
    const isNewlySettled = quest.status !== 'done' && quest.looksSettled === true && was?.looksSettled !== true
    const isNewlyClosed = quest.status === 'done' && !quest.isByHand && was !== undefined && was.status !== 'done'
    if (!(lean === 'close' && isNewlySettled) && !(lean === 'leaveOpen' && isNewlyClosed)) return []

    return [{ quest, lean, past: past.slice(-SHOWN) }]
  })
}

export const HABIT_SYSTEM = `You predict what one person would do with a quest: a question or task that came up in their chat.
You get the quests they closed or reopened by hand before, then new ones that ended the same way. Judge only by what their own past choices have in common, such as topic, depth, or how it ended. Do not judge whether the quest is really finished.

For each new quest answer:
- "close": it shares a topic or depth with quests they closed, and is unlike any they reopened.
- "leaveOpen": it is about the same topic or the same sort of work as a quest they reopened. Every quest here ended the same way, so ending alike does not count, and neither does being the only examples you have.
- "unsure": it is unlike both, or like both.
Closing one they still want is much worse than leaving one open, so when in doubt answer "unsure".`

export const habitSchema = (list: Doubt[]) => ({
  type: 'object',
  additionalProperties: false,
  required: list.map(d => d.quest.id),
  properties: Object.fromEntries(
    list.map(d => [d.quest.id, { type: 'string', enum: ['close', 'leaveOpen', 'unsure'] }]),
  ),
})

const about = (q: { title: string; kind: string; takeaway?: string }) => ({
  title: q.title,
  kind: q.kind,
  ...(q.takeaway && { outcome: q.takeaway }),
})

export function habitAsk(list: Doubt[]): string {
  const past = new Map(list.flatMap(d => d.past).map(c => [`${c.questId} ${c.did}`, c]))
  const lines = [...past.values()].map(c => JSON.stringify({ ...about(c), theyDid: c.did }))
  const fresh = list.map(d => JSON.stringify({ id: d.quest.id, ...about(d.quest) }))

  return `Past choices, oldest first:\n${lines.join('\n')}\n\nNew quests:\n${fresh.join('\n')}`
}

/** Follows the model only where it agrees with the clicks; anything else keeps the rules' choice. */
export function agreed(list: Doubt[], reply: string): Map<string, 'close' | 'leaveOpen'> {
  let said: Record<string, unknown> = {}
  try {
    said = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1))
  } catch {
    // Unreadable is the same as unsure.
  }

  return new Map(list.filter(d => said[d.quest.id] === d.lean).map(d => [d.quest.id, d.lean]))
}

export const followHabits = (choices: Map<string, 'close' | 'leaveOpen'>) => (b: Board): Board => ({
  ...b,
  side: b.side.map(q => {
    const choice = choices.get(q.id)
    // A click made while the model was thinking wins.
    if (choice === 'close' && q.status !== 'done' && q.looksSettled) return { ...q, status: 'done', isByHabit: true }
    if (choice === 'leaveOpen' && q.status === 'done' && !q.isByHand) {
      return { ...q, status: 'open', looksSettled: true, isByHabit: true }
    }

    return q
  }),
})

const ENDED: Record<Signal, string> = {
  explained: 'that got an answer',
  dropped: 'you said to skip',
  thanked: 'you thanked for and moved on from',
  confirmed: 'you confirmed',
  done: 'that got done',
  none: 'with no clear ending',
}

/** What was learned, in words, for `/quests learned`. */
export function describe(clicks: Click[]): string {
  if (clicks.length === 0) return 'Nothing learned yet. Close or reopen quests in the pane, and Side Quests learns from it.'
  const lines = (Object.keys(ENDED) as Signal[]).flatMap(signal =>
    [false, true].flatMap(task => {
      const some = clicks.filter(c => c.signal === signal && isTask(c) === task)
      if (some.length === 0) return []
      const { closed, reopened } = tally(some)
      const lean = signal === 'none' ? 'none' : leanOf(some)
      const effect = { close: 'similar ones now close by themselves', leaveOpen: 'similar ones now stay open', none: 'no change yet' }[lean]

      return [`- ${task ? 'Tasks' : 'Questions'} ${ENDED[signal]}: closed ${closed}, reopened ${reopened} (${effect})`]
    }),
  )
  const count = clicks.length === 1 ? '1 click' : `${clicks.length} clicks`

  return `Learned from ${count}, kept on this computer:\n${lines.join('\n')}\n/quests forget clears this.`
}
