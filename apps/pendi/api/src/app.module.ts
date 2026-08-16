import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { EventsModule } from '@pendi/events';
import { join } from 'node:path';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DbModule } from './db/db.module';
import { StorageModule } from './storage/storage.module';
import { CacheModule } from './cache/cache.module';
import { LlmModule } from './llm/llm.module';
import { MailModule } from './mail/mail.module';
import { AuthModule } from './auth/auth.module';
import { WeatherModule } from './weather/weather.module';
import { PlacesModule } from './places/places.module';
import { ProfileModule } from './profile/profile.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { PlansModule } from './plans/plans.module';
import { SuggestModule } from './suggest/suggest.module';
import { MediaModule } from './media/media.module';
import { ClipsModule } from './clips/clips.module';
import { LibraryModule } from './library/library.module';
import { FeedsModule } from './feeds/feeds.module';
import { TodosModule } from './todos/todos.module';
import { JournalModule } from './journal/journal.module';
import { TrackerModule } from './tracker/tracker.module';
import { TrackerComparisonsModule } from './tracker-comparisons/tracker-comparisons.module';
import { MediaComparisonsModule } from './media-comparisons/media-comparisons.module';
import { PursuitsModule } from './pursuits/pursuits.module';
import { ProjectsModule } from './projects/projects.module';
import { TimeSlicesModule } from './time-slices/time-slices.module';
import { LedgerModule } from './ledger/ledger.module';
import { ProgressModule } from './progress/progress.module';
import { RhythmsModule } from './rhythms/rhythms.module';
import { SocialModule } from './social/social.module';
import { CirclesModule } from './circles/circles.module';
import { ChatModule } from './chat/chat.module';
import { MessagesModule } from './messages/messages.module';
import { ModerationModule } from './moderation/moderation.module';
import { HealthModule } from './health/health.module';
import { RealtimeModule } from './realtime/realtime.module';
import { StoriesModule } from './stories/stories.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AppConfigModule } from './config/config.module';
import { BillingModule } from './billing/billing.module';
import { CardsModule } from './cards/cards.module';
import { CalendarFeedModule } from './calendar/calendar-feed.module';
import { CalendarSourcesModule } from './calendar-sources/calendar-sources.module';
import { IntegrationsModule } from './integrations/integrations.module';

@Module({
  imports: [
    // Load the monorepo-root .env (so the API gets SURREALDB_URL etc. when run
    // from its package dir), then any local .env, then process.env (docker).
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [join(__dirname, '../../../../.env'), '.env'],
    }),
    ScheduleModule.forRoot(),
    // The cross-process event bus (RabbitMQ). Global; `EventsPublisher` becomes
    // injectable everywhere. URL resolved from ConfigService at DI time (after
    // .env loads); no URL → publishes no-op and the app runs bus-less.
    EventsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        url: config.get<string>('RABBITMQ_URL'),
      }),
    }),
    CacheModule,
    LlmModule,
    DbModule,
    StorageModule,
    MailModule,
    AuthModule,
    WeatherModule,
    PlacesModule,
    ProfileModule,
    DashboardsModule,
    PlansModule,
    SuggestModule,
    MediaModule,
    ClipsModule,
    LibraryModule,
    FeedsModule,
    TodosModule,
    JournalModule,
    TrackerModule,
    TrackerComparisonsModule,
    MediaComparisonsModule,
    PursuitsModule,
    ProjectsModule,
    TimeSlicesModule,
    LedgerModule,
    ProgressModule,
    RhythmsModule,
    SocialModule,
    CirclesModule,
    ChatModule,
    MessagesModule,
    ModerationModule,
    HealthModule,
    RealtimeModule,
    StoriesModule,
    NotificationsModule,
    AppConfigModule,
    BillingModule,
    CardsModule,
    CalendarFeedModule,
    CalendarSourcesModule,
    IntegrationsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
