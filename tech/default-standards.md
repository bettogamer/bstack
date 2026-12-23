# Default standards

Eight rules on the shape of code, for any project. Where the project wrote its own rule, that one
wins. Each has a name to cite and the question that checks it against the code.

## `data-shape-first`
The shape of what is stored or passed is decided before the logic that uses it, and a shape that
several places read is defined once.
Ask: what shape does this change store or pass, and who else reads it?

## `domain-in-one-place`
A concept of the domain (a state, a kind, a role) lives in one structure, not in conditions
repeated across files. Code whose shape is clear and local stays plain.
Ask: is this condition on a state or a kind already written in another file?

## `validate-at-boundary`
Data is checked and turned into the project's own types where it enters (a form, a request, a
file, the answer of another service), and only there. Inside, the types are trusted.
Ask: is this data crossing a boundary right now?

## `types-reject-impossible`
What the domain forbids does not compile. Two values that mean different things do not share a
bare type, and a type comes from the schema that owns the shape, not from a copy made by hand.
Ask: can a value be built that the domain does not allow?

## `safe-to-run-twice`
Whatever writes ends in the same state however many times it runs and wherever the run before
stopped: it reads what is there and applies the difference.
Ask: what happens if this runs twice, or if the run before stopped half way?

## `separate-shared-state`
When two may write the same file, row or key at once, each first gets its own. They are put in
order (a lock, a single writer) only when one shared target is truly needed.
Ask: who else writes this at the same time?

## `easy-to-trace`
Fewer layers and less state to follow: no wrapper with a single caller, a return over a
mutation, a value derived over one kept in sync.
Ask: can a new reader say where this value comes from and what can change it in 30 seconds?

## `code-in-english`
Code is in English: files, folders, functions, types, commands, routes, tables and columns. What
a person reads is in the language of the product, and in one place.
Ask: is a file, a function, a table or a route in another language, or a text for a person
written outside that place?
