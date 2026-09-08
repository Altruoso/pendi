/**
 * The one ambient-date read a tool is allowed. Everything a tool stamps with
 * "today" goes through here, so a turn served by a UTC container still writes
 * the day the person is actually living in.
 */
import { todayInTz } from "@pendi/engine";
import { DATE, type ToolCtx } from "./ports.js";

/** `todayInTz` turns an unknown zone id into UTC rather than an error, which
 *  would end the chain early on a zone the next link could have answered. */
function knownZone(zone: string | undefined): string | undefined {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

/**
 * The user's local `YYYY-MM-DD`, from the best clock the runtime has: the
 * caller's own wall clock, else its zone, else the profile's zone, else the
 * offset a health snapshot captured, else the process zone — UTC on a server,
 * and the user's own zone when the agent runs on their device.
 */
export function localDay(ctx: ToolCtx): string {
  const stated = ctx.clock?.localTime?.slice(0, 10);
  if (stated && DATE.test(stated)) return stated;

  const zone =
    knownZone(ctx.clock?.timezone) ??
    knownZone(ctx.profile?.location?.timezone);
  if (zone) return todayInTz(zone);

  // `tzOffsetMin` is positive EAST of UTC (Asia/Kolkata = +330).
  const offsetMin = ctx.health?.tzOffsetMin;
  if (typeof offsetMin === "number" && Number.isFinite(offsetMin))
    return new Date(Date.now() + offsetMin * 60_000).toISOString().slice(0, 10);

  return todayInTz();
}
