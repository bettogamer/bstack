# Plan - <milestone>

Goal: <two or three lines: what the user will be able to do that they cannot do today.>

## Decisions

<!-- bstack:decisions -->
| # | Decision | Who decides | Answer |
|---|----------|-------------|--------|
| D1 | Where the entry point lives | owner | In the context menu, 2026-12-18 |
| D2 | Whether the event fires in combat | agent | Yes, measured with a prototype on 2026-12-18 |

## Out of scope

- <What a reader would expect to find here and will not, one line each.>

## Phases

<!-- bstack:phases -->
| ID | Phase | State | Shows |
|----|-------|-------|-------|
| P1 | Add an item from the menu | planned | Right click, "Add": the item appears in the list |
| P2 | Counter per item | planned | The row reads 3/8 and goes up |

<!-- bstack:verdicts -->
| Date | Phase | Client | Verdict | Commit |
|------|-------|--------|---------|--------|

## P1 - Add an item from the menu

- Shows: right click on an entry, "Add"; the item appears in the list and survives a restart.
- In: the menu entry, the stored list, one plain row per item.
- Out: counters, styling, the settings page.
- Uncertain: whether the menu can be extended without replacing it.

## P2 - Counter per item

- Shows: the row reads 3/8 and goes up when progress is made.
- In: the progress source, the text of the row.
- Out: the "done" state.
- Uncertain: nothing.
