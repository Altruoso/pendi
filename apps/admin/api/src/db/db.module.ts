import { Global, Module, type Provider } from '@nestjs/common';
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingAlertRepository,
  BillingConfigRepository,
  BillingEventRepository,
  BillingTimelineRepository,
  BillingTombstoneRepository,
  ConfigRepository,
  LlmHubRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
  WebhookHealthRepository,
} from '@pendi/data';
import { DbService } from './db.service';

// The admin app mostly queries the DB directly; these go through the shared
// `@pendi/data` repositories so the main API reads and writes the same shape.
const sharedRepos = [
  ConfigRepository,
  LlmHubRepository,
  BillingConfigRepository,
  AccessCodeRepository,
  SubscriptionRepository,
  AiUsageRepository,
  TrialLedgerRepository,
  BillingTombstoneRepository,
  BillingAlertRepository,
  // These two are here for the shared EntitlementService rather than for any
  // admin query of their own.
  BillingEventRepository,
  BillingTimelineRepository,
  UserRepository,
  WebhookHealthRepository,
] as const;
const repoProviders: Provider[] = sharedRepos.map((Repo) => ({
  provide: Repo,
  useFactory: (db: DbService) => new Repo(db),
  inject: [DbService],
}));

@Global()
@Module({
  providers: [DbService, ...repoProviders],
  exports: [DbService, ...sharedRepos],
})
export class DbModule {}
