# When there is no `spec-<app>` recipe

Answer from the repository and ask the owner only what it cannot answer: where specs are kept
and how they are named; which documents say what the product must do, and how to read them
without loading them whole; who decides what (the owner, a client) and what to do while a
client's answer is pending; the words of the domain and the language specs are written in; the
rules every change of this product must meet (roles, sizes, permissions). Write
`.claude/skills/spec-<app>/SKILL.md` from `recipe-template.md`, the file beside this one, with
real paths and names, nothing left as a placeholder. In a project that has `.claude/bstack.json`,
`node "<bstack>/scripts/setup.js" --specs <folder> --write` adds the folder of specs to it, where
`<bstack>` is the folder two above this file: the router reads it to see a spec that waits to be
built. In one that has no such file, tell the owner that `/bstack:setup-project` writes it;
whether this project uses bstack is theirs to say.
