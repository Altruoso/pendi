// `/link` — the only command that works before you are connected.
//
// It is also the only place in the package that shows a `danger` button, and
// the only one that asks twice. Disconnecting is not destructive to somebody's
// Pendi data, but it IS destructive to a thing they set up on purpose, and a
// single mis-tap that silently severs it would be the bot being careless with
// something the person had to open a browser to grant.
//
// `/link unlink --confirm` exists because a button is not a door. On a
// text-only surface there are no buttons at all, and "run /link again to
// disconnect" was never true — it showed the same button, which could not be
// pressed. Every affordance in this package has to have a command behind it, or
// the text tier is a demo rather than a supported surface.

import { z } from "zod";
import { arg } from "../args";
import { copy } from "../copy";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { Reply } from "../replies";

const status = defineSubcommand({
  name: "status",
  description: "Connect your Pendi account, or see the connection you have",
  args: z.object({}),
  async handler(ctx): Promise<Reply> {
    if (!ctx.link.linked) {
      // The device-code flow shows a code to type; the approval-URL flow puts
      // it in the URL. Saying the code only when there is one keeps the
      // approval path from mentioning something the person will never see.
      const text = ctx.link.userCode
        ? `${copy.link.prompt()}\n\n${copy.link.deviceCode(ctx.link.userCode)}`
        : copy.link.prompt();
      return {
        text,
        actions: [
          {
            label: copy.link.button,
            style: "primary",
            url: ctx.link.linkUrl,
            textFallback: `Connect Pendi: ${ctx.link.linkUrl}`,
          },
        ],
      };
    }

    // Connected. Report it plainly and offer the way out — a person should
    // never have to hunt for how to undo something they granted.
    return {
      text: copy.link.already(),
      actions: [
        {
          label: copy.link.unlinkButton,
          style: "danger",
          action: { kind: "link.unlink", confirmed: false },
          textFallback: "/link unlink",
        },
      ],
    };
  },
});

const unlinkArgs = z.object({
  confirm: arg
    .boolean({ desc: "Yes, disconnect — without this I'll just ask" })
    .optional(),
});

const unlink = defineSubcommand({
  name: "unlink",
  description: "Disconnect your Pendi account from here",
  args: unlinkArgs,
  async handler(ctx, a): Promise<Reply> {
    if (!ctx.link.linked) return { text: copy.link.notConnected() };
    // Without `confirm` this is the same two-step the button walks: ask first.
    // A destructive step reached by typing deserves the question exactly as
    // much as one reached by tapping.
    if (!a.confirm) return unlinkConfirmReply();
    await ctx.unlink();
    return { text: copy.link.unlinkDone() };
  },
});

export const linkCommand: CommandSpec = {
  name: "link",
  description: "Connect your Pendi account, or see the connection you have",
  // The one command that runs unauthenticated — everything else would have
  // nothing to say without a session.
  requiresLink: false,
  subcommands: [status, unlink],
  // Bare `/link` is how the docs and every other surface refer to it, and it
  // predates `unlink` existing at all.
  defaultSubcommand: "status",
};

/** The first tap's answer: ask, with the real button beside it. Exported so
 *  the action spec and the command agree on the wording without duplicating
 *  the button. */
export function unlinkConfirmReply(): Reply {
  return {
    text: copy.link.unlinkAsk(),
    actions: [
      {
        label: copy.link.unlinkConfirmButton,
        style: "danger",
        action: { kind: "link.unlink", confirmed: true },
        textFallback: "/link unlink confirm:true",
      },
    ],
  };
}
