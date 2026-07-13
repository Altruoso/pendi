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

// The admin app mostly queries the DB directly, but app-config + model-hub +
// billing writes reuse shared @pendi/data repositories so the main API
// reads/writes the exact same shape. DbService implements the package's
// DbHandle (has getDb()).
const sharedRepos = [
  ConfigRepository,
  LlmHubRepository,
  BillingConfigRepository,
  AccessCodeRepository,
  SubscriptionRepository,
  AiUsageRepository,
  TrialLedgerRepository,
  BillingTombstoneRepository,
  // Operator-attention billing alerts (orphaned revocations) — the admin
  // alerts view reads + acks them.
  BillingAlertRepository,
  // Needed by the shared EntitlementService (@pendi/billing) wired in
  // BillingModule for the admin subscription actions (disable/cancel/refund/…).
  BillingEventRepository,
  // Append-only per-user billing timeline (#131) — the shared EntitlementService
  // writes it, and the admin billing view reads it for the per-user event feed.
  BillingTimelineRepository,
  UserRepository,
  // Per-provider webhook heartbeat — the admin billing view reads it to show
  // "last webhook received" + a silence warning.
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
