import { type INestApplication, Logger } from '@nestjs/common';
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
 * from the package entry point). Rather than hard-code the string, decorate a
 * probe and look for the key whose value carries back the `cronTime` we passed
 * in — `cronTime` is the decorator's first, documented argument, so the walk
 * below reads whatever key the installed version happens to write.
 */
const PROBE_CRON_TIME = CronExpression.EVERY_YEAR;

class CronProbe {
  @Cron(PROBE_CRON_TIME)
  job(): void {
    // Never invoked, and never mounted: this class is not a provider, so no
    // scheduler ever discovers it. The decorator, not the body, is the point.
  }
}

/**
 * What a version of `@nestjs/schedule` whose metadata this file cannot read
 * costs: not the app, only the check.
 */
const UNREADABLE =
  "@nestjs/schedule's @Cron no longer records its cronTime in method " +
  'metadata, so this app can no longer see which of its jobs are declared. ' +
  'The boot check for a scheduled job that silently lost its name is no ' +
  'longer checking anything. Update cron-registration.ts for the installed ' +
  'version.';

let lookedUp = false;
let optionsKey: string | undefined;

/**
 * Looked up on first use rather than at import: a module-evaluation throw here
 * would take the API down before a logger exists, and this check protects no
 * user capability — it must never be the reason nobody can log in.
 */
function cronOptionsMetadataKey(): string | undefined {
  if (lookedUp) return optionsKey;
  lookedUp = true;
  const decorated: object = CronProbe.prototype.job;
  for (const key of Reflect.getOwnMetadataKeys(decorated) as unknown[]) {
    const value: unknown = Reflect.getOwnMetadata(key, decorated);
    if (
      typeof value === 'object' &&
      value !== null &&
      (value as { cronTime?: unknown }).cronTime === PROBE_CRON_TIME
    ) {
      optionsKey = String(key);
      break;
    }
  }
  return optionsKey;
}

/**
 * Every `@Cron` method that `@nestjs/schedule` would turn into a job, or `null`
 * when the decorator's metadata can no longer be read at all.
 *
 * Mirrors `ScheduleExplorer.explore()`: controllers and providers, instances
 * that exist and have a prototype, and only wrappers whose dependency tree is
 * static — the explorer logs a warning and registers nothing for a request- or
 * transient-scoped provider, so counting one here would fail a boot that is
 * behaving exactly as the library intends.
 */
export function declaredCrons(app: INestApplication): DeclaredCron[] | null {
  const key = cronOptionsMetadataKey();
  if (key === undefined) return null;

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
      const options: unknown = Reflect.getMetadata(key, fn);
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

/** `1 cron job` / `2 cron jobs`. A count that reads as a typo in the message is
 *  a message the reader stops trusting at the moment it matters most. */
const plural = (n: number, noun: string): string =>
  `${n} ${noun}${n === 1 ? '' : 's'}`;

/** `became a job` / `became jobs`. The noun is a predicate complement here, not
 *  a counted subject, so `plural()` would render "1 job became"; zero takes the
 *  plural. The one job left standing is this branch's LIKELIEST rendering — two
 *  sweeps take one name and the survivor is the whole finding — so it is the
 *  last count in this file that can afford to read as a typo. */
const becameJobs = (n: number): string =>
  `became ${n === 1 ? 'a job' : 'jobs'}`;

/**
 * Refuse to serve if any declared cron job did not reach the scheduler.
 *
 * The overwrite happens in `SchedulerOrchestrator.addCron`, which assigns into
 * a plain object at `options.name || randomUUID()`: a second job under a name
 * already there replaces the first, with no error, no warning and nothing in
 * any log. `SchedulerRegistry.addCronJob` DOES throw on a duplicate name, which
 * is easy to mistake for the library already covering this — but the
 * orchestrator mounts from its own already-collapsed map, so by the time the
 * registry is written the duplicate is gone and that check never fires for a
 * decorator-declared job. Do not delete this on the strength of the registry's.
 *
 * Today every `@Cron` in this app declines to name itself, so each takes a
 * fresh UUID and all of them register. The day two of them are given the same
 * `name:` — the natural thing to add in order to trigger or inspect a job
 * through `SchedulerRegistry` — one sweep stops running, and its absence is the
 * only symptom there is.
 *
 * Both sides of the comparison are read from the running app, so neither can
 * fall out of step with the source: adding or deleting a `@Cron` moves the
 * declared count and the registry size together.
 */
export function assertEveryCronRegistered(app: INestApplication): void {
  const declared = declaredCrons(app);
  if (declared === null) {
    new Logger('CronRegistration').error(UNREADABLE);
    return;
  }
  const registered = app.get(SchedulerRegistry).getCronJobs().size;
  if (registered === declared.length) return;

  // Empty only in the `registered > declared.length` branch below — the other
  // needs at least one declaration to be short of. `Declared: .` is the same
  // kind of tell as a mismatched plural: it reads as a broken message exactly
  // where the reader has to trust one.
  const declaredList =
    declared.length > 0
      ? ` Declared: ${declared.map((cron) => cron.site).join(', ')}.`
      : '';

  if (registered > declared.length) {
    throw new Error(
      `The scheduler holds ${plural(registered, 'cron job')}, more than the ` +
        `${plural(declared.length, '@Cron method')} this app declares. This ` +
        'check counts decorators, so a job registered by hand through ' +
        'SchedulerRegistry.addCronJob is one it cannot account for: declare ' +
        `it with @Cron, or teach this check about it.${declaredList}`,
    );
  }

  const sitesByName = new Map<string, string[]>();
  for (const cron of declared) {
    if (cron.name === undefined) continue;
    sitesByName.set(cron.name, [
      ...(sitesByName.get(cron.name) ?? []),
      cron.site,
    ]);
  }
  const shared = [...sitesByName].filter(([, jobs]) => jobs.length > 1);

  throw new Error(
    'Scheduled work went missing at boot: ' +
      `${plural(declared.length, '@Cron method')} declared, only ` +
      `${registered} ${becameJobs(registered)}. ` +
      (shared.length > 0
        ? 'These share a name, and only the last one to register survives — ' +
          'the rest would never have run: ' +
          `${shared
            .map(([name, jobs]) => `'${name}' (${jobs.join(', ')})`)
            .join('; ')}. Give one of them a different name, or drop the ` +
          'name option so it takes a generated one.'
        : 'No two declared jobs share an explicit name, so a collision is ' +
          'not the cause. Two other things land here: ' +
          'ScheduleModule.forRoot({ cronJobs: false }) mounts no @Cron at ' +
          'all, and SchedulerRegistry.deleteCronJob removes one that was ' +
          `already mounted.${declaredList}`),
  );
}
