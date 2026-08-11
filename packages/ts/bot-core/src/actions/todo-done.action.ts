import { completeTodo } from "../commands/todo.command";
import type { ActionSpec } from "../spec";

/** The Done button. Delegates to the command's own completion path, which
 *  re-reads the to-do first — so a button pressed after somebody already ticked
 *  it off answers warmly instead of writing again. */
export const todoDoneAction: ActionSpec<"todo.done"> = {
  kind: "todo.done",
  run: (ctx, action) => completeTodo(ctx, action.todoId),
};
