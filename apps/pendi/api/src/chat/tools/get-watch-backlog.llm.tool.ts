import { computeBacklog } from '../../media/backlog';
import type { LlmTool } from './types';

export const getWatchBacklogTool: LlmTool = {
  declaration: {
    name: 'get_watch_backlog',
    description:
      "Aired-but-unwatched episodes per tracked series, with per-episode and total minutes. ALWAYS call this before scheduling catch-up/backlog watching — size the block from totalMin (plus a small buffer), never guess. If totalMin exceeds the free time today, schedule what fits and say what's left.",
    input_schema: { type: 'object', properties: {} },
  },
  async run(ctx) {
    const nowIso = new Date().toISOString();
    const lookback = new Date(Date.now() - 30 * 86400000).toISOString();
    const horizon = new Date(Date.now() + 15 * 86400000).toISOString();
    const [tracked, releases] = await Promise.all([
      ctx.trackedMedia.listByUser(ctx.userId),
      ctx.releases.forUser(ctx.userId, lookback, horizon),
    ]);
    const backlog = computeBacklog(tracked, releases, nowIso);
    const totalMin = backlog.reduce((a, b) => a + (b.totalMin ?? 0), 0);
    return {
      result: { series: backlog, totalMin },
      summary: backlog.length
        ? `Backlog: ${backlog
            .map(
              (b) =>
                `${b.title} ${b.unwatched.length} eps${b.totalMin ? ` (~${b.totalMin}m)` : ''}`,
            )
            .join(', ')}`
        : 'Backlog is clear',
    };
  },
};
