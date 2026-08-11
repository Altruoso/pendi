// `/link` — the only command that works before you are connected.
//
// It is also the only place in the package that shows a `danger` button, and
// the only one that asks twice. Disconnecting is not destructive to somebody's
// Pendi data, but it IS destructive to a thing they set up on purpose, and a
// single mis-tap that silently severs it would be the bot being careless with
// something the person had to open a browser to grant.

import { z } from "zod";
import { encodeAction } from "../actions/codec";
import { copy } from "../copy";
import type { CommandSpec } from "../spec";
import type { Reply } from "../replies";

export const linkCommand: CommandSpec = {
  name: "link",
  description: "Connect your Pendi account, or see the connection you have",
  // The one command that runs unauthenticated — everything else would have
  // nothing to say without a session.
  requiresLink: false,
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
          textFallback: "Run /link again to disconnect",
        },
      ],
    };
  },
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
        textFallback: encodeAction({ kind: "link.unlink", confirmed: true }),
      },
    ],
  };
}
