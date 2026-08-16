import type { INestApplication } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Cron, CronExpression, SchedulerRegistry } from '@nestjs/schedule';

/** One `@Cron`-decorated method found on a live provider or controller. */
export interface DeclaredCron {
  /** `ClassName.methodName` — where the decorator is written. */
  readonly site: string;
  /** The explicit `name:` option, or `undefined` for an unnamed job. */
  readonly name: string | undefined;
}

/**
 * `@Cron` records its options on the decorated FUNCTION, under a metadata key
 * that `@nestjs/schedule` does not export (`schedule.constants` is not reachable
 * from the package entry point). Rather than hard-code that string, decorate a
 * probe and look for the key whose value carries back the `cronTime` we passed
 * in — `cronTime` is the decorator's first, documented argument, so the walk
 * below reads whatever key the installed version happens to write.
 */
const PROBE_CRON_TIME = CronExpression.EVERY_YEAR;

class CronProbe {
  @Cron(PROBE_CRON_TIME)
  job(): void {
    // Never invoked. The decorator, not the body, is the point: this method
    // exists only so its metadata can be read back a few lines below.
  }
}

function cronOptionsMetadataKey(): string {
  const decorated: object = CronProbe.prototype.job;
  for (const key of Reflect.getOwnMetadataKeys(decorated) as unknown[]) {
    const value: unknown = Reflect.getOwnMetadata(key, decorated);
    if (
      typeof value === 'object' &&
      value !== null &&
      (value as { cronTime?: unknown }).cronTime === PROBE_CRON_TIME
    ) {
      return String(key);
    }
  }
  throw new Error(
    "@nestjs/schedule's @Cron no longer records its cronTime in method " +
      'metadata, so this app can no longer see which of its jobs are ' +
      'declared. Update cron-registration.ts for the installed version.',
  );
}

const CRON_OPTIONS_KEY = cronOptionsMetadataKey();

/**
 * Every `@Cron` method that `@nestjs/schedule` would turn into a job.
 *
 * Mirrors `ScheduleExplorer.explore()`: controllers and providers, instances
 * that exist and have a prototype, and only wrappers whose dependency tree is
 * static — the explorer logs a warning and registers nothing for a request- or
 * transient-scoped provider, so counting one here would fail a boot that is
 * behaving exactly as the library intends.
 */
export function declaredCrons(app: INestApplication): DeclaredCron[] {
  const discovery = app.get(DiscoveryService, { strict: false });
  const scanner = app.get(MetadataScanner, { strict: false });
  const found: DeclaredCron[] = [];

  for (const wrapper of [
    ...discovery.getControllers(),
    ...discovery.getProviders(),
  ]) {
    const instance: unknown = wrapper.instance;
    if (instance === null || typeof instance !== 'object') continue;
    const prototype: unknown = Object.getPrototypeOf(instance);
    if (prototype === null || !wrapper.isDependencyTreeStatic()) continue;

    const members = instance as Record<string, unknown>;
    for (const method of scanner.getAllMethodNames(prototype as object)) {
      const fn: unknown = members[method];
      if (typeof fn !== 'function') continue;
      const options: unknown = Reflect.getMetadata(CRON_OPTIONS_KEY, fn);
      if (typeof options !== 'object' || options === null) continue;
      const name: unknown = (options as { name?: unknown }).name;
      found.push({
        site: `${instance.constructor.name}.${method}`,
        name: typeof name === 'string' ? name : undefined,
      });
    }
  }
  return found;
}

/**
 * Refuse to serve if any declared cron job did not reach the scheduler.
 *
 * `@nestjs/schedule` keys its cron table by `options.name || randomUUID()`, and
 * a job registering under a name already in that table REPLACES the one there
 * — no error, no warning, nothing in any log. Today every `@Cron` in this app
 * declines to name itself, so each takes a fresh UUID and all of them register.
 * The day two of them are given the same `name:` — the natural thing to add in
 * order to trigger or inspect a job through `SchedulerRegistry` — one sweep
 * stops running, and its absence is the only symptom there is.
 *
 * Both sides of the comparison are read from the running app, so neither can
 * fall out of step with the source: adding or deleting a `@Cron` moves the
 * declared count and the registry size together. What it does assume is that
 * the registry holds nothing BUT the decorated jobs, which is true while no
 * code calls `SchedulerRegistry.addCronJob` by hand — today none does.
 */
export function assertEveryCronRegistered(app: INestApplication): void {
  const declared = declaredCrons(app);
  const registered = app.get(SchedulerRegistry).getCronJobs().size;
  if (registered === declared.length) return;

  const sitesByName = new Map<string, string[]>();
  for (const cron of declared) {
    if (cron.name === undefined) continue;
    sitesByName.set(cron.name, [
      ...(sitesByName.get(cron.name) ?? []),
      cron.site,
    ]);
  }
  const shared = [...sitesByName].filter(([, sites]) => sites.length > 1);

  throw new Error(
    `${declared.length} @Cron methods are declared but the scheduler holds ` +
      `${registered} jobs. ` +
      (shared.length > 0
        ? `Jobs sharing a name replace each other: ${shared
            .map(([name, sites]) => `'${name}' (${sites.join(' and ')})`)
            .join('; ')}.`
        : `No two declared jobs share an explicit name; the declared jobs are ${declared
            .map((cron) => cron.site)
            .join(', ')}.`),
  );
}
