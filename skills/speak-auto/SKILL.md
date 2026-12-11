---
description: Toggle reading every reply aloud automatically
argument-hint: on | short | off
---

Run exactly this one bash command and show the user its output:

```
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/speak.py" --auto $ARGUMENTS
```

`short` reads only the first few sentences of each reply; `on` reads every
reply in full. If the user gave no argument, ask which of `on`, `short` or `off`
they want instead of guessing. Warning to relay when turning it on: replies arrive
frequently — most people prefer on-demand `/speak` after trying auto for a day.
