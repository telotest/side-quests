import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const MAIN = '11111111-1111-4111-8111-111111111111'
const SIDE = '22222222-2222-4222-8222-222222222222'
const FORK = '33333333-3333-4333-8333-333333333333'
const OTHER = '44444444-4444-4444-8444-444444444444'
const DIR = '/transcripts'

const PANE = {
  plugin: 'side-quests',
  component: 'Pane',
  requestId: 'side-quests',
  props: {
    title: 'Quests',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
  surface: 'desktop',
} as const

const BAND = {
  plugin: 'side-quests',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
  surface: 'desktop',
} as const

const jsonl = (...rows: object[]) => rows.map(r => `${JSON.stringify(r)}\n`).join('')
const human = (sessionId: string, content: unknown) => ({ type: 'user', sessionId, origin: { kind: 'human' }, message: { content } })
const reply = (sessionId: string, text: string) => ({
  type: 'assistant',
  sessionId,
  message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] },
})
const title = (sessionId: string, customTitle: string) => ({ type: 'custom-title', sessionId, customTitle })

const quest = (fields: object) => ({
  title: 'A quest',
  question: 'A question?',
  kind: 'concept',
  origin: 'asked',
  parentId: '',
  later: false,
  answered: false,
  takeaway: '',
  ...fields,
})
const found = (fields: object) => ({ main: null, newQuests: [], answered: [], revisited: [], ...fields })

/** The engine beneath the mod: files, a store, and a model that `answer`s. */
function world(on: On, files: Record<string, string>, answer: (ask: string) => object | null) {
  const asks: string[] = []
  const filled: string[] = []
  const ran: (readonly string[])[] = []
  const store = new Map<string, unknown>()
  const panes = new Set<string>()
  const bytes = (path: string) => new TextEncoder().encode(files[path] ?? '')
  const clock = mock.clock(on)
  mock.store(on, store as never)
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', (_, e) => {
    panes.add(e.id)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    panes.delete(e.id)

    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: [...panes].map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })),
  }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: MAIN }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.info', () => ({ value: { transcriptPath: `${DIR}/${MAIN}.jsonl` } as never }))
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.stat', (_, e) => ({ value: { size: bytes(e.path).length, kind: 'file', mtimeMs: 0, isLink: false } }) as never)
  on('fs.list', () => ({
    value: Object.keys(files).map(path => ({
      name: path.slice(DIR.length + 1),
      kind: 'file' as const,
      size: bytes(path).length,
      mtimeMs: 0,
      isLink: false,
    })),
  }))
  on('fs.read', (_, e) => {
    const from = e.offset ?? 0

    return { value: new TextDecoder().decode(bytes(e.path).slice(from, from + (e.length ?? 4e6))) }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)

    return { isFilled: true } as never
  })
  on('process.run', (_, e) => {
    ran.push(e.argv)

    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('model.complete', (_, e) => {
    asks.push(e.prompt)
    const reply = answer(e.prompt)
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

    return {
      value: reply
        ? { isAnswered: true, text: JSON.stringify(reply), usage }
        : { isAnswered: false, reason: 'empty-reply', usage },
    } as never
  })

  return { clock, asks, filled, ran, files, panes }
}

const start = { cwd: '/work', surface: 'desktop', isInteractive: true } as const
const mainFile = jsonl(human(MAIN, 'help me ship the login fix'), reply(MAIN, 'Claim it first.'))

test('a question asked in a side chat is caught, linked and kept for later', async ($, on) => {
  const w = world(
    on,
    {
      [`${DIR}/${MAIN}.jsonl`]: mainFile,
      [`${DIR}/${SIDE}.jsonl`]:
        mainFile +
        jsonl(
          title(SIDE, 'Side chat'),
          title(SIDE, 'btw: nudge'),
          human(SIDE, [
            { type: 'text', text: '<system-reminder>\nforked\n</system-reminder>' },
            { type: 'text', text: '<!-- attach -->\n> drifted for 2 or more replies\n\ncheck this up later — é' },
          ]),
        ),
    },
    () => found({ newQuests: [quest({ title: 'How the drift nudge works', question: 'How does the nudge work?', later: true })] }),
  )
  await $.session.start(start)
  await w.clock.advance(5_000)
  expect(w.asks).toHaveLength(0)

  w.files[`${DIR}/${SIDE}.jsonl`] += jsonl(reply(SIDE, 'You can save it with /quest.'))
  await w.clock.advance(20_000)
  expect(w.asks).toHaveLength(1)
  expect(w.asks[0]).toContain('SIDE chat titled "nudge"')
  expect(w.asks[0]).toContain('> drifted for 2 or more replies\n\ncheck this up later — é')
  expect(w.asks[0]!.includes('forked')).toBe(false)
  expect(w.asks[0]!.includes('ship the login fix')).toBe(false)

  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /How the drift nudge works/ })).toBeTruthy()
  const press = async (name: string) =>
    ui.press({ key: String((await ui.findAll({ type: 'Button' })).find(b => String(b.key).startsWith(name))?.key) })
  const labels = (await ui.findAll({ type: 'Button' })).map(b => b.text)
  expect(labels.some(l => l?.includes('Asked in side chat'))).toBe(false)
  await press('t-')
  const link = (await ui.findAll({ type: 'Button' })).find(b => b.text?.includes('Asked in side chat: nudge'))
  await ui.press({ key: String(link?.key) })
  expect(w.ran).toEqual([['open', `claude://claude.ai/epitaxy/local_${SIDE}`]])

  await press('x-')
  expect(await ui.find({ type: 'Text', text: /How the drift nudge works/ })).toBe(undefined)
  await ui.press({ key: 'undo' })
  expect(await ui.find({ type: 'Text', text: /How the drift nudge works/ })).toBeTruthy()
  await press('d-')
  expect(await ui.find({ type: 'Text', text: /^Answered$/ })).toBeTruthy()
  await w.clock.advance(8_000)
  expect(await ui.find({ type: 'Text', text: /^Answered$/ })).toBe(undefined)
  await ui.unmount()
})

test('other sessions and plain forks are left alone', async ($, on) => {
  const w = world(
    on,
    {
      [`${DIR}/${MAIN}.jsonl`]: mainFile,
      [`${DIR}/${FORK}.jsonl`]: mainFile + jsonl(title(FORK, 'A branch'), human(FORK, 'go on'), reply(FORK, 'ok')),
      [`${DIR}/${OTHER}.jsonl`]: jsonl(title(OTHER, 'btw: x'), human(OTHER, 'hi'), reply(OTHER, 'hello')),
    },
    () => found({}),
  )
  await $.session.start(start)
  await w.clock.advance(15_000)
  expect(w.asks).toHaveLength(0)
})

test('a later answer resolves the quest by itself, wherever it was given', async ($, on) => {
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: mainFile }, ask => {
    const id = /"id":"(\w+)","title":"What a migration is"/.exec(ask)?.[1]

    return id
      ? found({ answered: [{ id, takeaway: 'A versioned change to the database.' }], newQuests: [quest({ title: 'Undoing a migration', parentId: id })] })
      : found({
          main: { goal: 'Ship the login fix', nextStep: 'Claim the card', progressed: true },
          newQuests: [quest({ title: 'What a migration is' })],
        })
  })
  await $.session.start(start)
  await $.prompt.submit({ text: 'what is a migration' } as never)
  await $.turn.complete({ answer: 'First claim the card.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 'a' })
  await w.clock.advance(10)
  w.files[`${DIR}/${SIDE}.jsonl`] =
    mainFile + jsonl(title(SIDE, 'btw: migrations'), human(SIDE, 'explain migrations'), reply(SIDE, 'A migration is...'))
  await w.clock.advance(5_000)

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /side quest/ }))?.text).toBe('1 side quest')
  await ui.press({ key: 'fold-done' })
  const answered = (await ui.findAll({ type: 'Button' })).find(b => b.text === 'What a migration is')
  await ui.press({ key: String(answered?.key) })
  expect(await ui.find({ type: 'Text', text: /versioned change/ })).toBeTruthy()
  expect(JSON.stringify(await ui.drawn())).toContain('Answered in side chat: migrations')
  await ui.unmount()
})

test('a quest nobody came back to is brought up, one at a time', async ($, on) => {
  let n = 0
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: mainFile }, () =>
    n++ === 0 ? found({ newQuests: [quest({ title: 'First' }), quest({ title: 'Second', later: true, question: 'Second?' })] }) : found({}),
  )
  await $.session.start(start)
  const say = async () => {
    await $.prompt.submit({ text: 'next' } as never)
    await $.turn.complete({ answer: 'ok', reason: 'answer', durationMs: 1, isAborted: false, turnId: `t${n}` })
    await w.clock.advance(10)
  }
  await say()
  await say()
  let ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Come back to$/ })).toBe(undefined)
  await ui.unmount()

  await say()
  ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /You said you'd come back/ })).toBeTruthy()
  await ui.press({ key: 'back-side' })
  expect(w.filled).toEqual(['/btw Second?'])
  await ui.press({ key: 'back-later' })
  expect(await ui.find({ type: 'Text', text: /^Come back to$/ })).toBe(undefined)
  await ui.unmount()
})

test('a question survives the model being unreachable', async ($, on) => {
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: mainFile }, () => null)
  await $.session.start(start)
  await $.prompt.submit({ text: 'why use Vitest over Jest' } as never)
  await $.turn.complete({ answer: 'ok', reason: 'answer', durationMs: 1, isAborted: false, turnId: 'a' })
  await w.clock.advance(70_000)

  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /why use Vitest over Jest/ })).toBeTruthy()
  await ui.unmount()
})

test('the main quest is judged from everything said, even before the mod was here', async ($, on) => {
  const before = jsonl(
    human(MAIN, 'i wanna build a tool to organise my side questions'),
    reply(MAIN, 'Good idea.'),
    { ...human(MAIN, 'a skill was loaded'), isMeta: true },
    { ...human(MAIN, 'This session is being continued'), isCompactSummary: true },
    human(MAIN, '<command-name>/model</command-name>'),
  )
  const goals = ['Learn how to use the pane', 'Build a side question organiser', 'Something else']
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: before }, () =>
    found({ main: { goal: goals.shift() ?? '', nextStep: 'Try it', progressed: true } }),
  )
  await $.session.start(start)
  const say = async (text: string) => {
    await $.prompt.submit({ text } as never)
    await $.turn.complete({ answer: 'ok', reason: 'answer', durationMs: 1, isAborted: false, turnId: text })
    await w.clock.advance(10)
  }
  await say('how to use this side quest')
  expect(w.asks[0]).toContain('- i wanna build a tool to organise my side questions')
  expect(w.asks[0]!.includes('a skill was loaded')).toBe(false)
  expect(w.asks[0]!.includes('being continued')).toBe(false)
  expect(w.asks[0]!.includes('command-name')).toBe(false)

  await say('yes start it')
  expect(w.asks[1]).toContain('- how to use this side quest')
  expect(w.asks[1]!.includes('- yes start it')).toBe(false)
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Build a side question organiser$/ })).toBeTruthy()
  await ui.press({ key: 'goal-edit' })
  expect(w.filled).toEqual(['/main-quest Build a side question organiser'])

  await $.command.run({ command: 'main-quest', args: 'Ship Side Quests' } as never)
  await say('push it')
  expect(w.asks[2]).toContain('"goalSetByUser":true')
  expect(await ui.find({ type: 'Text', text: /^Ship Side Quests$/ })).toBeTruthy()
  await ui.unmount()
})

test('nothing shows until a quest is saved, then one line opens and closes the pane', async ($, on) => {
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: mainFile }, () => found({ newQuests: [quest({ title: 'What a JWT is' })] }))
  await $.session.start(start)
  await w.clock.advance(5_000)
  expect(w.panes.size).toBe(0)
  const band = await $.ui.mount(BAND)
  expect(await band.find({ type: 'Button' })).toBe(undefined)

  await $.prompt.submit({ text: 'what is a JWT' } as never)
  await $.turn.complete({ answer: 'ok', reason: 'answer', durationMs: 1, isAborted: false, turnId: 'a' })
  await w.clock.advance(10)
  expect(w.panes.size).toBe(0)
  expect((await band.find({ type: 'Text', text: /saved/ }))?.text).toBe('1 side quest saved')

  await band.press({ key: 'toggle' })
  expect([...w.panes]).toEqual(['side-quests'])
  expect((await band.find({ type: 'Button' }))?.text).toBe('Close')
  await band.press({ key: 'toggle' })
  expect(w.panes.size).toBe(0)
  expect((await band.find({ type: 'Button' }))?.text).toBe('Open')
  await band.unmount()
})

test('the line names a quest to come back to', async ($, on) => {
  let n = 0
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: mainFile }, () =>
    n++ === 0 ? found({ newQuests: [quest({ title: 'What a JWT is', later: true })] }) : found({}),
  )
  await $.session.start(start)
  for (const turnId of ['a', 'b', 'c']) {
    await $.prompt.submit({ text: 'next' } as never)
    await $.turn.complete({ answer: 'ok', reason: 'answer', durationMs: 1, isAborted: false, turnId })
    await w.clock.advance(10)
  }
  const band = await $.ui.mount(BAND)
  expect(await band.find({ type: 'Text', text: /^Come back to: What a JWT is$/ })).toBeTruthy()
  await band.unmount()
})

test('off makes no model calls, and on does not catch up', async ($, on) => {
  const w = world(on, { [`${DIR}/${MAIN}.jsonl`]: mainFile }, () => found({ newQuests: [quest({ title: 'Quest' })] }))
  await $.session.start(start)
  const say = async (text: string) => {
    await $.prompt.submit({ text } as never)
    await $.turn.complete({ answer: 'ok', reason: 'answer', durationMs: 1, isAborted: false, turnId: text })
    await w.clock.advance(5_000)
  }
  await say('first')
  expect(w.asks).toHaveLength(1)
  await $.command.run({ command: 'quests', args: '' } as never)
  expect(w.panes.size).toBe(1)

  await $.command.run({ command: 'quests', args: 'off' } as never)
  expect(w.panes.size).toBe(0)
  const band = await $.ui.mount(BAND)
  expect(await band.find({ type: 'Button' })).toBe(undefined)
  await say('while off')
  w.files[`${DIR}/${SIDE}.jsonl`] =
    mainFile + jsonl(title(SIDE, 'btw: hidden'), human(SIDE, 'asked while off'), reply(SIDE, 'ok'))
  await w.clock.advance(15_000)
  expect(w.asks).toHaveLength(1)

  await $.command.run({ command: 'quests', args: 'on' } as never)
  await w.clock.advance(15_000)
  expect(w.asks).toHaveLength(1)
  expect(await band.find({ type: 'Button' })).toBeTruthy()
  w.files[`${DIR}/${SIDE}.jsonl`] += jsonl(human(SIDE, 'asked after'), reply(SIDE, 'ok'))
  await w.clock.advance(5_000)
  expect(w.asks).toHaveLength(2)
  expect(w.asks[1]).toContain('asked after')
  await say('back again')
  expect(w.asks).toHaveLength(3)
  await band.unmount()
})
