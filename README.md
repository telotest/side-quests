# Side Quests

Every answer opens another question. Side Quests keeps track of them, so you can get back to what you were doing.

<img src="images/demo.gif" width="830" alt="An animation of one chat, shown twice. First, someone starts building a tiny Git to learn how it works. Their questions push the goal off the top of the chat, until they type: wait, where was I? Then the same chat plays with Side Quests. The goal stays pinned beside it, each question is saved with the reason, one is ticked off after they say thanks, and one they said they would do later is kept.">

After each reply, a short Claude Haiku call sorts what you said. It closes a quest only when it's sure, because one left open costs you a glance and one closed by mistake is forgotten.

<details>
<summary>The same chat, step by step</summary>
<br>

<img src="images/how-it-works.png" width="830" alt="Five messages and what Side Quests does with each. 1: I want to understand how Git works by building a tiny version. It becomes the main quest, because it is what you came for. 2: why does Git use hashes for names? Saved as a side quest, because it asks how something works and is not a step of the build. 3: ah ok thanks, now how do I store a folder? The hash question is ticked off, because you were happy with the answer and went back to building. 4: what happens if two files get the same hash? It stays open, marked Looks settled, because it got an answer but nothing shows it sank in. 5: I want to learn how packfiles work later. Saved and brought back if nobody mentions it for a while, because you said later.">

</details>

It works for fixing things too. Here someone is finding out why a garden sensor's battery dies in 3 days:

<img src="images/demo-sensor.png" width="410" alt="Main quest: fix ESP32 garden sensor draining battery in days. Three side quests: the difference between light sleep and deep sleep, which looks settled, why voltage regulators draw idle current, and designing a proper case.">

The rest of the time, you only see one small line:

<img src="images/line.png" width="540" alt="A line above the message box that says 4 side quests saved, with a Close button for the pane">

## Install

In the terminal you need Claude Code 2.1.292 or later (check with `claude --version`).

At the prompt of a Claude Code terminal session (answer `y` to add the marketplace, then pick the user scope):

```
/plugin install side-quests --marketplace telotest/side-quests
```

From a shell:

```
claude plugin install side-quests --marketplace telotest/side-quests
```

In the desktop app: click + next to the message box, then Plugins, Add marketplace with `telotest/side-quests`, then Add plugin.

## What it does

- **Quiet until needed:** nothing shows until a side quest is saved. Then a small line above the message box says how many are open, or which one to come back to. Press **Open** to see the pane.
- **Main quest:** your goal and its one next step, at the top of the pane. It's judged from everything you've said in the main chat, and corrects itself as that becomes clearer. Press the pencil to write it yourself; it then stays as you wrote it.
- **Catches questions by itself**, in the main chat and in every side chat opened from it. There is no command to type.
- **Links each quest to its chat:** see where it was asked and where it was resolved, and open that side chat.
- **Quests from quests:** a question that grew out of another one is nested under it.
- **Resolves by itself, carefully:** a quest closes only after real follow-through: you asked for it and it got done, you say you did it, checked it or understood it, or you're happy with the answer ("ok thanks") and move on to something unrelated. One question and one answer isn't enough; the quest stays open, marked **Looks settled**. If only part of it is done, it shrinks to what's left. Press a green tick to reopen a resolved quest.
- **Learns from you:** when you close or reopen a quest by hand, it remembers. Once you've closed at least three that ended the same way, it can close similar ones by itself. Once you've reopened one, it leaves similar ones open. Both need your past clicks and the quest's topic to agree. Open a quest to see when this happened.
- **Come back to:** an open quest nobody has mentioned for a while is brought back in that small line and in the pane, one at a time. Ones you said you'd do "later" come first.
- **Left from earlier sessions:** open quests from other sessions in the same folder can be brought back or dropped from the pane.

## The pane

Each quest has at most three actions, shown as icons. Hover over one to see its name.

| Icon | What it does |
| --- | --- |
| Circle | Marks the quest resolved |
| Speech bubble | Puts the question in the message box as a side chat (`/btw`). Delete `/btw` to ask it in the main chat |
| Bin | Deletes the quest. Press the quest's title to see it, along with where the question was asked |
| Clock | On "Come back to" only: not now |

Marking, reopening, deleting and "not now" can be undone for a few seconds with the arrow above the list. Resolved quests and ones from earlier sessions stay folded until you open them.

## Commands (optional)

- `/quests` opens the pane
- `/quests off` stops tracking in this chat: nothing is read and no Haiku calls are made. Your quests are kept, and it stays off if you resume the chat
- `/quests on` starts it again. Questions asked while it was off aren't picked up, though what you said may still help it judge your main quest
- `/quests learned` shows what it has learned from your clicks, and `/quests forget` clears it
- `/quest <text>` saves a side quest by hand
- `/main-quest <goal>` sets your main quest by hand

## How it follows side chats

A side chat runs as its own session, so the mod reads its transcript from the folder that holds the main chat's, every 5 seconds, and only for side chats opened from this chat. Transcripts are only read, never changed.

## Cost and data

One short Haiku call per reply, in the main chat and in its side chats, unless you turn it off with `/quests off`. Your messages and the answers go to the same Claude account the session uses. When your past clicks might change what happens to a quest, one more short call shows Haiku up to 12 similar ones for each quest it checks.

These are kept on your computer, outside any project, and never sent to the author of this mod:

- open quests, for up to 60 days, so another session in the same folder can bring them back
- your last 100 closes and reopens: the quest's title, its one-line outcome, what kind it was, how it ended, how long it was open, and when you clicked. `/quests forget` deletes them

## Limits

- Opening a side chat from the pane works on macOS only.
- Quests carry over between sessions only where the mod is installed in both.

## Help

If something looks wrong, `/quests off` stops it in that chat. Report problems at [github.com/telotest/side-quests/issues](https://github.com/telotest/side-quests/issues).
