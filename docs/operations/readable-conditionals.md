# Readable conditionals

`vp check` reads the lint block in `vite.config.ts`. The editor configuration in
`.oxlintrc.json` carries the same two rules:

- `eslint/no-nested-ternary` rejects a conditional used as either outcome of
  another conditional, including parenthesized alternatives.
- `boardsesh/readable-ternary` allows at most three boolean operands in a
  ternary's condition. It counts `&&` and `||` leaves through parentheses, type
  assertions and negation. A comparison or named predicate call counts as one
  operand. Source line length is deliberately not a threshold.

This keeps short choices such as `selected ? primary : secondary` and
`enabled && available && !pending ? connect() : false` valid. The reviewed
Quantum branch has four operands (`quantumActions`, `controlAvailable`,
`!pending`, `!localConnected`), so it fails even without a nested ternary.

Use an explicit branch when a choice has several outcomes or calls an action.
A named predicate also works when the condition itself has a useful name.
For render expressions, use a small named selector or renderer; keep it in the
same lexical scope and preserve lazy evaluation of its outcomes. Do not turn a
choice into an eagerly evaluated lookup table, move hooks between branches,
or add an async helper that changes when a promise yields.

Generated code, vendored controller bundles, firmware scripts and the Drizzle
journal retain their existing exclusions. Maintained application code has no
rule exceptions. The regression suite runs the actual `vp check` command on
temporary maintained-source fixtures; CI's full-repository lint job uses that
same command.
