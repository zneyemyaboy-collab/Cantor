// node:test runs after hooks in registration order. Close sockets, workers and
// SQLite handles before removing the directories that own them on Windows.
const stacks = new WeakMap();

export function deferCleanup(t, fn) {
  let stack = stacks.get(t);
  if (!stack) {
    stack = [];
    stacks.set(t, stack);
    t.after(async () => {
      const errors = [];
      for (const release of stack.reverse()) {
        try { await release(); } catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, errors.map((e) => e.message).join("\n"));
    });
  }
  stack.push(fn);
}
