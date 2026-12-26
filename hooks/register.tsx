import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import {
  EMPTY,
  SAID_CHARS,
  SYSTEM,
  buildAsk,
  cleanPrompt,
  clip,
  forgotten,
  headSession,
  isSideTitle,
  keepRaw,
  merge,
  newId,
  parseReply,
  readRows,
  readSaid,
  schemaFor,
} from './logic'
import { HABIT_SYSTEM, MAX_CLICKS, agreed, describe, doubts, followHabits, habitAsk, habitSchema } from './habits'
import { ICONS } from './icons'
import type { IconName } from './icons'
import type { Board, ChatCursor, Click, Exchange, Leftover, OldQuests, SideQuest, Source, View } from '../types'

const PANE = 'side-quests'
const TITLE = 'Quests'
const TICK_MS = 5_000
const HEAD_BYTES = 65_536
const CHUNK_BYTES = 2_000_000
/** A minute of ticks before a question is kept as it was typed. */
const MAX_ATTEMPTS = 12
/** Exchanges taken from a side chat that was already long when first seen. */
const MAX_BACKLOG = 15
const LEFTOVER_DAYS = 60
const UNDO_MS = 8_000

// Change a shape tag whenever that value's fields change.
const board = atom({ plugin: 'side-quests', key: 'board' } as const, EMPTY, { shape: 'board-1' })
const queue = atom({ plugin: 'side-quests', key: 'queue' } as const, [] as Exchange[], { shape: 'queue-1' })
const chats = atom({ plugin: 'side-quests', key: 'chats' } as const, [] as ChatCursor[], { shape: 'chats-1' })
const leftovers = atom({ plugin: 'side-quests', key: 'leftovers' } as const, [] as Leftover[], { shape: 'leftovers-1' })
const view = atom(
  { plugin: 'side-quests', key: 'view' } as const,
  { openId: '', folds: [], undo: null } as View,
  { shape: 'view-1' },
)
/** Turned off by the person: nothing is read for quests until they turn it on. */
const isOff = atom({ plugin: 'side-quests', key: 'isOff' } as const, false as boolean, { shape: 'isOff-1' })
const isPaneOpen = atom({ plugin: 'side-quests', key: 'isPaneOpen' } as const, false as boolean, { shape: 'isPaneOpen-1' })
const old = atom(
  { plugin: 'side-quests', key: 'quests' } as const,
  { main: null, side: [], isUpdating: false } as OldQuests,
  { shape: 'quests-1' },
)

const change = ($: EngineInterface, fn: (b: Board) => Board) =>
  update($, board, fn, { lasts: 'transcript' })

const patch = (id: string, fields: Partial<SideQuest>) => (b: Board): Board => ({
  ...b,
  side: b.side.map(q => (q.id === id ? { ...q, ...fields } : q)),
})
const remove = (id: string) => (b: Board): Board => ({ ...b, side: b.side.filter(q => q.id !== id) })
const snooze = (id: string) => (b: Board): Board => patch(id, { touchedTurn: b.turn })(b)

const toggleOpen = (id: string) => (v: View): View => ({ ...v, openId: v.openId === id ? '' : id })
const toggleFold = (name: string) => (v: View): View => ({
  ...v,
  folds: v.folds.includes(name) ? v.folds.filter(f => f !== name) : [...v.folds, name],
})

/** Changes one quest and offers to take it back for a few seconds. */
async function changeWithUndo($: EngineInterface, quest: SideQuest, text: string, fn: (b: Board) => Board) {
  const index = (await read($, board)).side.findIndex(q => q.id === quest.id)
  const undo = { text, quest, index }
  await change($, fn)
  await update($, view, v => ({ ...v, undo }))
  $.clock.after(UNDO_MS, () =>
    void update($, view, v => (v.undo?.quest.id === quest.id && v.undo.text === text ? { ...v, undo: null } : v)),
  )
}

async function undoLast($: EngineInterface) {
  const { undo } = await read($, view)
  if (!undo) return
  await change($, b => {
    const side = b.side.filter(q => q.id !== undo.quest.id)
    side.splice(Math.max(0, undo.index), 0, undo.quest)

    return { ...b, side }
  })
  await update($, view, v => ({ ...v, undo: null }))
}

const CLICKS = 'clicks'
const readClicks = async ($: EngineInterface) => ((await $.store.get(CLICKS)) as Click[] | undefined) ?? []

/** Closes or reopens a quest, and learns from it once it can no longer be undone. */
async function clickQuest($: EngineInterface, q: SideQuest, did: Click['did']) {
  const isClosing = did === 'closed'
  await changeWithUndo($, q, isClosing ? 'Resolved' : 'Reopened', b =>
    patch(
      q.id,
      isClosing
        ? { status: 'done', isByHand: true, isByHabit: false }
        : { status: 'open', looksSettled: false, isThanked: false, isByHand: false, isByHabit: false, signal: 'none', touchedTurn: b.turn },
    )(b),
  )
  $.clock.after(UNDO_MS, () => void learn($, q, did).catch(error => $.ui.log(`side-quests: click not learned: ${error}`)))
}

async function learn($: EngineInterface, q: SideQuest, did: Click['did']) {
  const { side, turn } = await read($, board)
  const isStill = side.find(s => s.id === q.id)?.status === (did === 'closed' ? 'done' : 'open')
  if (!isStill || (await read($, isOff))) return
  const clicks = (await readClicks($)).filter(c => c.questId !== q.id || c.did !== did)
  if (did === 'reopened' && q.isByHand) {
    // They took back their own close; the mod was not wrong about anything.
    await $.store.set(CLICKS, clicks.filter(c => c.questId !== q.id))

    return
  }
  const at = await $.clock.now()
  const click: Click = {
    questId: q.id,
    did,
    title: q.title,
    kind: q.kind,
    ...(q.takeaway && { takeaway: q.takeaway }),
    signal: q.signal ?? 'none',
    origin: q.origin,
    isLater: q.isLater,
    quietTurns: turn - q.touchedTurn,
    hoursOpen: Math.round((at - q.createdAt) / 360_000) / 10,
    at,
  }
  await $.store.set(CLICKS, [...clicks, click].slice(-MAX_CLICKS))
}

/** Checks what the rules just decided against what this person did with quests like it. */
async function checkHabits($: EngineInterface, before: Board) {
  const list = doubts(before, await read($, board), await readClicks($))
  if (list.length === 0) return
  const r = await $.model.complete({
    model: 'haiku',
    system: HABIT_SYSTEM,
    prompt: habitAsk(list),
    schema: habitSchema(list),
    maxTokens: 400,
    timeoutMs: 20_000,
  })
  if (r.isAnswered) await change($, followHabits(agreed(list, r.text)))
}

async function openPane($: EngineInterface) {
  const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE })
  await update($, isPaneOpen, () => isPlaced)
}

/** Notes the close itself: the `ui.close` hook hears only closes from outside the mod. */
async function closePane($: EngineInterface) {
  await $.ui.close({ id: PANE })
  await update($, isPaneOpen, () => false)
}

/** Turns tracking on or off for this chat, and keeps that when it is resumed. */
async function setOff($: EngineInterface, value: boolean) {
  if ((await read($, isOff)) === value) return
  if (!value) {
    // What was said while it was off is stepped over, not caught up on.
    await followSideChats($, own, ignored, true).catch(error =>
      $.ui.log(`side-quests: side chats not read: ${error}`),
    )
    lastPrompt = ''
  }
  await update($, isOff, () => value, { lasts: 'transcript' })
}

/** Reads the oldest waiting exchange for quests; true when there was one. */
async function drainOne($: EngineInterface): Promise<boolean> {
  const x = (await read($, queue))[0]
  if (!x) return false

  const current = await read($, board)
  const r = await $.model
    .complete({
      model: 'haiku',
      system: SYSTEM,
      prompt: buildAsk(current, x, said ?? []),
      schema: schemaFor(current),
      maxTokens: 1500,
      timeoutMs: 45_000,
    })
    .catch(() => null)
  const found = r?.isAnswered ? parseReply(r.text) : null

  if (!found && x.attempts + 1 < MAX_ATTEMPTS) {
    await update($, queue, ([head, ...rest]) => (head ? [{ ...head, attempts: head.attempts + 1 }, ...rest] : rest))

    return false
  }

  const now = await $.clock.now()
  await change($, b => {
    if (!found) return keepRaw(b, x, now)

    return merge(b, found, x.source, now).board
  })
  if (found) await checkHabits($, current).catch(error => $.ui.log(`side-quests: habits not checked: ${error}`))
  await update($, queue, list => list.slice(1))

  return true
}

/** What the person said before the mod was here to hear it. */
async function readOwnChat($: EngineInterface): Promise<string[]> {
  try {
    return await readSaidFrom($)
  } catch (error) {
    $.ui.log(`side-quests: earlier messages not read: ${error}`)

    return []
  }
}

async function readSaidFrom($: EngineInterface): Promise<string[]> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath || !(await $.fs.exists(transcriptPath))) return []
  const { size } = await $.fs.stat(transcriptPath)
  const found: string[] = []
  let offset = 0
  while (offset < size) {
    const chunk = await $.fs.read(transcriptPath, { offset, length: CHUNK_BYTES })
    const end = chunk.lastIndexOf('\n')
    if (end < 0) {
      offset += CHUNK_BYTES
      continue
    }
    const whole = chunk.slice(0, end + 1)
    found.push(...readSaid(whole.split('\n')))
    offset += new TextEncoder().encode(whole).length
  }

  return found
}

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/'))

/**
 * Finds this session's side chats beside its transcript and reads what is new;
 * `isSkipping` moves past it without keeping it.
 */
async function followSideChats($: EngineInterface, own: string, ignored: Set<string>, isSkipping = false) {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return
  const dir = dirOf(transcriptPath)
  // A side chat of a forked session can open on that fork's own ancestor.
  const heads = new Set([own])
  const ownHead = headSession(await $.fs.read(transcriptPath, { offset: 0, length: HEAD_BYTES }))
  if (ownHead) heads.add(ownHead)

  for (const entry of await $.fs.list(dir)) {
    const id = entry.name.replace(/\.jsonl$/, '')
    if (entry.kind !== 'file' || id === entry.name || id === own || ignored.has(id)) continue

    const path = `${dir}/${entry.name}`
    const saved = (await read($, chats)).find(c => c.id === id)
    if (!saved) {
      const head = headSession(await $.fs.read(path, { offset: 0, length: HEAD_BYTES }))
      if (head === undefined) continue
      if (!heads.has(head)) {
        ignored.add(id)
        continue
      }
    }

    let cursor: ChatCursor = saved ?? { id, title: 'Side chat', isSide: false, parent: '', offset: 0, prompt: '' }
    if (entry.size <= cursor.offset) continue
    const fresh: Omit<Exchange, 'attempts'>[] = []

    while (cursor.offset < entry.size) {
      const chunk = await $.fs.read(path, { offset: cursor.offset, length: CHUNK_BYTES })
      const end = chunk.lastIndexOf('\n')
      if (end < 0) {
        // A row longer than a chunk is stepped over; a half-written one waits.
        if (entry.size - cursor.offset < CHUNK_BYTES) break
        cursor = { ...cursor, offset: cursor.offset + CHUNK_BYTES }
        continue
      }
      const whole = chunk.slice(0, end + 1)
      const got = readRows(cursor, whole.split('\n'))
      fresh.push(...got.exchanges)
      cursor = { ...got.cursor, offset: cursor.offset + new TextEncoder().encode(whole).length }
    }

    // A plain fork, or a side chat of another session, is not ours to follow.
    if (cursor.parent !== own || (!cursor.isSide && fresh.length > 0)) {
      ignored.add(id)
      continue
    }
    if (fresh.length > 0 && !isSkipping) {
      await update($, queue, list => [
        ...list,
        ...fresh.slice(-MAX_BACKLOG).map(x => ({ ...x, attempts: 0 })),
      ])
    }
    await update($, chats, list => [...list.filter(c => c.id !== id), cursor])
  }
}

type Kept = { cwd: string; at: number; quests: SideQuest[] }
const keyOf = (sessionId: string) => `open:${sessionId}`

async function loadLeftovers($: EngineInterface, own: string) {
  const cwd = await $.session.cwd()
  const now = await $.clock.now()
  const found: Leftover[] = []
  for (const key of await $.store.keys()) {
    if (!key.startsWith('open:') || key === keyOf(own)) continue
    const kept = (await $.store.get(key)) as Kept | undefined
    if (!kept || now - kept.at > LEFTOVER_DAYS * 86_400_000) {
      await $.store.delete(key)
    } else if (kept.cwd === cwd) {
      found.push(...kept.quests.map(quest => ({ sessionId: key.slice('open:'.length), quest })))
    }
  }
  await update($, leftovers, () => found)
}

async function takeLeftover($: EngineInterface, { sessionId, quest }: Leftover, isKept: boolean) {
  const key = keyOf(sessionId)
  const kept = (await $.store.get(key)) as Kept | undefined
  if (kept) await $.store.set(key, { ...kept, quests: kept.quests.filter(q => q.id !== quest.id) })
  await update($, leftovers, list => list.filter(l => l.quest.id !== quest.id))
  if (isKept) {
    await change($, b => {
      const { parentId: _, ...own } = quest

      return { ...b, side: [...b.side, { ...own, status: 'open', touchedTurn: b.turn }] }
    })
  }
}

async function fill($: EngineInterface, text: string) {
  const { isFilled } = await $.prompt.fill({ text })
  if (!isFilled) $.ui.toast(`Couldn't reach the message box. The question is: ${text}`)
}

/** The pane draws no app links, so the system opens the side chat's own. */
async function openChat($: EngineInterface, id: string) {
  const ran = await $.process.run(['open', `claude://claude.ai/epitaxy/local_${id}`]).catch(() => null)
  if (ran?.exitCode !== 0) $.ui.toast("Couldn't open that side chat. Find it by its name in the sidebar.")
}

let lastPrompt = ''
let own = ''
/** The person's messages in this chat, oldest first; null until read. */
let said: string[] | null = null
let isIdle = false
let isBusy = false
let lastSaved = ''
const ignored = new Set<string>()

async function work($: EngineInterface) {
  if (isBusy || isIdle || !own) return
  isBusy = true
  try {
    if (!(await read($, isOff))) {
      said ??= await readOwnChat($)
      await followSideChats($, own, ignored).catch(error => $.ui.log(`side-quests: side chats not read: ${error}`))
    }
    while (!(await read($, isOff)) && (await drainOne($))) {
      // One exchange at a time, so each sees the quests before it.
    }
    const b = await read($, board)
    const open = b.side.filter(q => q.status !== 'done')
    const text = JSON.stringify(open)
    // A chat that is closing reads as one that never began; its quests are kept.
    const isGone = b.turn === 0 && b.side.length === 0
    if (text !== lastSaved && !isGone) {
      const kept: Kept = { cwd: await $.session.cwd(), at: await $.clock.now(), quests: open }
      await (open.length > 0 ? $.store.set(keyOf(own), kept) : $.store.delete(keyOf(own)))
      lastSaved = text
    }
  } finally {
    isBusy = false
  }
}

/** A side chat is followed from its main chat, so the mod rests inside one. */
async function isInSideChat($: EngineInterface) {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath || !(await $.fs.exists(transcriptPath))) return false
  const head = headSession(await $.fs.read(transcriptPath, { offset: 0, length: HEAD_BYTES }))
  if (head === undefined || head === own) return false
  const { size } = await $.fs.stat(transcriptPath)
  const tail = await $.fs.read(transcriptPath, { offset: Math.max(0, size - CHUNK_BYTES) })

  return [...tail.matchAll(/"customTitle":"([^"]*)"/g)].some(m => isSideTitle(m[1] ?? ''))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    own = await $.session.id()
    isIdle = await isInSideChat($).catch(() => false)
    if (isIdle) return next(e)

    await $.command.register({ name: 'quests', description: 'Open the quests pane, or: off, on, learned, forget' })
    await $.command.register({ name: 'quest', description: 'Save a side quest by hand' })
    await $.command.register({ name: 'main-quest', description: 'Set your main quest by hand' })
    // The pane waits to be asked for; one left up by a reload is still up.
    const panes = await $.ui.panes()
    await update($, isPaneOpen, () => panes.some(p => p.id === PANE && p.isPlaced))

    const before = await read($, old)
    const now = await $.clock.now()
    if (before.side.length > 0 || before.main) {
      await change($, b =>
        b.turn > 0 || b.side.length > 0
          ? b
          : {
              ...b,
              main: before.main,
              side: before.side.map(q => ({
                ...q,
                question: q.title,
                origin: 'asked',
                isLater: false,
                source: { chat: 'main' },
                createdAt: now,
                touchedTurn: 0,
              })),
            },
      )
      await update($, old, () => ({ main: null, side: [], isUpdating: false }))
    }
    await loadLeftovers($, own).catch(error => $.ui.log(`side-quests: earlier quests not read: ${error}`))
    $.clock.every(TICK_MS, () => void work($))

    return next(e)
  })

  on('command.run', { command: 'quests' }, async ($, e) => {
    const word = e.args.trim().toLowerCase()
    if (word === 'off') {
      await setOff($, true)
      await closePane($)

      return { text: 'Side Quests is off for this chat. Your quests are kept. /quests on turns it back on.' }
    }
    if (word === 'on') {
      await setOff($, false)

      return { text: 'Side Quests is on for this chat.' }
    }
    if (word === 'learned') return { text: describe(await readClicks($)) }
    if (word === 'forget') {
      await $.store.delete(CLICKS)

      return { text: 'Side Quests forgot what it learned from your clicks. Your quests are kept.' }
    }
    if (word) return { text: 'Use /quests to open the pane, or add a word: off, on, learned (what it learned from you) or forget.' }
    await openPane($)

    return { text: 'Quests pane opened.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    const panes = await $.ui.panes()
    await update($, isPaneOpen, () => panes.some(p => p.id === PANE && p.isPlaced))

    return closed
  })

  on('command.run', { command: 'quest' }, async ($, e) => {
    const title = e.args.trim()
    if (!title) return { text: 'Add what to look into later, e.g. /quest how does npm ci work' }
    const now = await $.clock.now()
    await change($, b => {
      const quest: SideQuest = {
        id: newId(),
        title: clip(title, 90),
        question: title,
        kind: 'curiosity',
        status: 'open',
        origin: 'added',
        isLater: true,
        source: { chat: 'main' },
        createdAt: now,
        touchedTurn: b.turn,
      }

      return { ...b, side: [...b.side, quest] }
    })

    return { text: `Side quest saved: ${title}` }
  })

  on('command.run', { command: 'main-quest' }, async ($, e) => {
    const goal = e.args.trim()
    if (!goal) return { text: 'Name your goal, e.g. /main-quest ship the login fix' }
    await change($, b => ({
      ...b,
      main: { goal, nextStep: b.main?.nextStep ?? 'Ask Claude for the first step', waitingTurns: 0, isSet: true },
    }))

    return { text: `Main quest set: ${goal}` }
  })

  on('prompt.submit', ($, e, next) => {
    if (!e.isMeta && !e.command) {
      // A message sent while Claude works adds to the one it is working on.
      const text = cleanPrompt(e.text)
      lastPrompt = lastPrompt ? `${lastPrompt}\n\n${text}` : text
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (await read($, isOff)) {
      lastPrompt = ''

      return next(e)
    }
    if (!isIdle && !e.agentId && e.reason === 'answer' && lastPrompt && e.answer) {
      const x: Exchange = {
        prompt: clip(lastPrompt, 4000),
        answer: clip(e.answer, 8000),
        source: { chat: 'main' },
        attempts: 0,
      }
      lastPrompt = ''
      // The transcript may or may not hold this message yet.
      said ??= await readOwnChat($)
      const latest = clip(x.prompt, SAID_CHARS)
      if (said.at(-1) !== latest) said.push(latest)
      await update($, queue, list => [...list, x])
      $.clock.after(0, () => void work($))
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (isIdle || e.props.hasSurvey || e.props.view.agentId || (await read($, isOff))) return next(e)
    const b = await read($, board)
    const count = b.side.filter(q => q.status !== 'done').length
    if (count === 0) return next(e)

    const back = forgotten(b)[0]
    const isUp = await read($, isPaneOpen)
    const { Box, Text, Button } = $.ui.resolve(e)

    return (
      <Box alignItems="center" justifyContent="space-between" gap="sm">
        <Text dimColor size="footnote">
          {back ? `Come back to: ${clip(back.title, 60)}` : count === 1 ? '1 side quest saved' : `${count} side quests saved`}
        </Text>
        <Button key="toggle" plain dimColor label={isUp ? 'Close' : 'Open'} onPress={() => (isUp ? closePane($) : openPane($))} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    // Only the desktop app draws a picture on a button; elsewhere a glyph stands in.
    const Svg = e.surface === 'desktop' && 'Svg' in ui ? ui.Svg : null
    const b = await read($, board)
    const v = await read($, view)
    const waiting = (await read($, queue)).length
    const earlier = await read($, leftovers)
    const open = b.side.filter(q => q.status !== 'done')
    const done = b.side.filter(q => q.status === 'done')
    const back = forgotten(b)[0]
    const isResting = await read($, isOff)

    const icon = (key: string, name: IconName, hint: string, onPress: () => Promise<unknown>) => (
      <Box key={`i-${key}`} flexShrink={0} hover={{ scope: key }}>
        {Svg ? (
          <Button key={key} plain label={hint} onPress={onPress}>
            <Box paddingX="xs">
              <Svg source={ICONS[name].svg} alt={hint} width={18} height={18} />
            </Box>
          </Button>
        ) : (
          <Button key={key} plain label={ICONS[name].glyph} onPress={onPress} />
        )}
      </Box>
    )
    /** The icon's name, over its own row, so showing it moves nothing. */
    const hint = (key: string, text: string, side: 'left' | 'right') => (
      <Box
        key={`h-${key}`}
        position="absolute"
        top={0}
        {...(side === 'left' ? { left: 5 } : { right: 5 })}
        display="none"
        hover={{ scope: key, display: 'flex' }}
        backgroundColor="userMessageBackground"
        paddingX="sm"
      >
        <Text size="caption">{text}</Text>
      </Box>
    )
    const ask = (q: SideQuest) => fill($, `/btw ${q.question}`)
    const drop = (q: SideQuest) => changeWithUndo($, q, 'Deleted', remove(q.id))
    const reopen = (q: SideQuest) => clickQuest($, q, 'reopened')

    const from = (key: string, verb: string, s: Source) =>
      s.chat === 'main' ? (
        <Text dimColor size="caption">{verb} in main chat</Text>
      ) : (
        <Button key={key} plain dimColor label={`${verb} in side chat: ${s.title}`} onPress={() => openChat($, s.id)} />
      )

    const row = (q: SideQuest, depth: number, list: SideQuest[]): RenderChildren => {
      const isDone = q.status === 'done'
      const isOpen = v.openId === q.id
      const where = isDone ? q.answeredIn : q.origin === 'added' ? undefined : q.source
      const verb = isDone ? 'Resolved' : q.origin === 'spotted' ? 'Came up' : 'Asked'

      return (
        <Box key={`q-${q.id}`} flexDirection="column" gap="xs" marginLeft={depth > 0 ? 'md' : undefined}>
          <Box key={`r-${q.id}`} gap="xs" alignItems="flex-start">
            {isDone
              ? icon(`o-${q.id}`, 'answered', 'Still unclear? Reopen', () => reopen(q))
              : icon(`d-${q.id}`, 'open', 'Mark resolved', () => clickQuest($, q, 'closed'))}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Button key={`t-${q.id}`} plain label={q.title} onPress={() => update($, view, toggleOpen(q.id))}>
                <Box flexDirection="column">
                  <Text dimColor={isDone} weight={isOpen ? 'medium' : 'regular'}>{q.title}</Text>
                  {!isDone && q.looksSettled && !isOpen && <Text dimColor size="caption">Looks settled</Text>}
                </Box>
              </Button>
            </Box>
            {isDone
              ? isOpen && icon(`x-${q.id}`, 'bin', 'Delete', () => drop(q))
              : icon(`a-${q.id}`, 'ask', 'Ask in side chat', () => ask(q))}
            {isDone ? hint(`o-${q.id}`, 'Still unclear? Reopen', 'left') : hint(`d-${q.id}`, 'Mark resolved', 'left')}
            {isDone ? isOpen && hint(`x-${q.id}`, 'Delete', 'right') : hint(`a-${q.id}`, 'Ask in side chat', 'right')}
          </Box>

          {isOpen && (
            <Box key={`m-${q.id}`} gap="xs" alignItems="flex-start" marginLeft={4}>
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
                {q.takeaway && <Text size="footnote">{!isDone && q.looksSettled ? `Looks settled: ${q.takeaway}` : q.takeaway}</Text>}
                {q.isByHabit && (isDone || q.looksSettled) && (
                  <Text dimColor size="caption">
                    {isDone ? 'Closed because you usually close ones like this' : "Left open because you've reopened ones like this"}
                  </Text>
                )}
                {!isDone && q.question !== q.title && <Text dimColor size="footnote">{q.question}</Text>}
                {!isDone && q.isLater && <Text dimColor size="caption">You said you'd come back to this</Text>}
                {where && from(`s-${q.id}`, verb, where)}
              </Box>
              {!isDone && icon(`x-${q.id}`, 'bin', 'Delete', () => drop(q))}
              {!isDone && hint(`x-${q.id}`, 'Delete', 'right')}
            </Box>
          )}

          {depth < 3 && list.filter(c => c.parentId === q.id).map(c => row(c, depth + 1, list))}
        </Box>
      )
    }
    // A quest whose parent is not in the same list stands on its own.
    const tree = (list: SideQuest[]) => {
      const ids = new Set(list.map(q => q.id))

      return list.filter(q => !q.parentId || !ids.has(q.parentId)).map(q => row(q, 0, list))
    }
    const fold = (name: string, label: string, body: () => RenderChildren) => (
      <Box key={`f-${name}`} flexDirection="column" gap="sm">
        <Button
          key={`fold-${name}`}
          plain
          dimColor
          label={`${v.folds.includes(name) ? '▾' : '▸'} ${label}`}
          onPress={() => update($, view, toggleFold(name))}
        />
        {v.folds.includes(name) && body()}
      </Box>
    )

    return (
      <Box flexDirection="column" gap="lg">
        {isResting && (
          <Box key="off" alignItems="center" justifyContent="space-between" gap="sm">
            <Text dimColor size="footnote">Tracking is off for this chat</Text>
            <Button key="turn-on" label="Turn on" onPress={() => setOff($, false)} />
          </Box>
        )}
        <Box flexDirection="column" gap="xs">
          <Text dimColor size="caption">Main quest</Text>
          {b.main ? (
            <Box flexDirection="column" gap="xs">
              <Box key="goal" gap="xs" alignItems="flex-start">
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text size="heading" weight="semibold">{b.main.goal}</Text>
                </Box>
                {icon('goal-edit', 'edit', 'Change', () => fill($, `/main-quest ${b.main?.goal ?? ''}`))}
                {hint('goal-edit', 'Change', 'right')}
              </Box>
              <Text dimColor>Next: {b.main.nextStep}</Text>
              {b.main.waitingTurns >= 2 && (
                <Text color="warning" size="footnote">Waiting for {b.main.waitingTurns} replies</Text>
              )}
            </Box>
          ) : (
            <Text dimColor>Appears after your first question.</Text>
          )}
        </Box>

        {back && (
          <Box key="back" flexDirection="column" borderStyle="round" borderColor="warning" padding="sm" gap="xs">
            <Text color="warning" size="caption">Come back to</Text>
            <Text weight="semibold">{back.title}</Text>
            <Box key="back-row" alignItems="center" gap="xs">
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text dimColor size="caption">
                  {back.isLater ? "You said you'd come back to this" : 'Still open'}
                </Text>
              </Box>
              {icon('back-side', 'ask', 'Ask in side chat', () => ask(back))}
              {icon('back-later', 'later', 'Not now', () => changeWithUndo($, back, 'Coming back later', snooze(back.id)))}
              {icon('back-drop', 'bin', 'Delete', () => drop(back))}
              {hint('back-side', 'Ask in side chat', 'left')}
              {hint('back-later', 'Not now', 'left')}
              {hint('back-drop', 'Delete', 'left')}
            </Box>
          </Box>
        )}

        <Box flexDirection="column" gap="sm">
          {/* Undo shares the heading's row, so offering it moves nothing you might press next. */}
          <Box key="head" alignItems="center" justifyContent="space-between" gap="sm">
            <Text dimColor size="caption">
              {open.length === 1 ? '1 side quest' : `${open.length} side quests`}
              {waiting > 0 ? `, reading ${waiting} new` : ''}
            </Text>
            {v.undo ? (
              <Box key="undo-row" alignItems="center" gap="xs">
                <Text dimColor size="caption">{v.undo.text}</Text>
                {icon('undo', 'back', 'Undo', () => undoLast($))}
              </Box>
            ) : null}
            {v.undo ? hint('undo', 'Undo', 'right') : null}
          </Box>
          {open.length === 0 && (
            <Text dimColor>Nothing open. Questions you ask here or in a side chat show up by themselves.</Text>
          )}
          {tree(open)}
        </Box>

        {done.length > 0 && fold('done', `${done.length} resolved`, () => tree(done.slice(-12).reverse()))}

        {earlier.length > 0 &&
          fold('earlier', `${earlier.length} from earlier sessions`, () =>
            earlier.slice(0, 8).map(l => (
              <Box key={`l-${l.quest.id}`} gap="xs" alignItems="flex-start">
                {icon(`lb-${l.quest.id}`, 'back', 'Bring back', () => takeLeftover($, l, true))}
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text>{l.quest.title}</Text>
                </Box>
                {icon(`ld-${l.quest.id}`, 'bin', 'Delete', () => takeLeftover($, l, false))}
                {hint(`lb-${l.quest.id}`, 'Bring back', 'left')}
                {hint(`ld-${l.quest.id}`, 'Delete', 'right')}
              </Box>
            )),
          )}
      </Box>
    )
  })
}
