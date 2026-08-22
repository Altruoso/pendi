import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  CreateRhythmRequest,
  Rhythm,
  RhythmSuggestionsResponse,
  UpdateRhythmRequest,
  WeatherSummary,
} from '@pendi/types';
import { rankRhythms, seedRhythmSuggestions, today } from '@pendi/engine';
import { RhythmRepository } from './rhythms.repository';
import { ProfileRepository } from '../profile/profile.repository';
import { WeatherService } from '../weather/weather.service';

/**
 * Rhythms — the "pick it back up" tracker. Suggestions are DETERMINISTIC and
 * `aiAvailable` only reports whether a key exists to polish the copy further.
 * The chat `track_rhythm` tool writes these same rows.
 */
@Injectable()
export class RhythmsService {
  constructor(
    private readonly rhythms: RhythmRepository,
    private readonly profiles: ProfileRepository,
    private readonly weather: WeatherService,
    private readonly config: ConfigService,
  ) {}

  list(userId: string): Promise<Rhythm[]> {
    return this.rhythms.listByUser(userId);
  }

  create(userId: string, req: CreateRhythmRequest): Promise<Rhythm> {
    return this.rhythms.createFor(userId, {
      ...req,
      createdAt: new Date().toISOString(),
    });
  }

  async update(
    userId: string,
    id: string,
    req: UpdateRhythmRequest,
  ): Promise<Rhythm> {
    const updated = await this.rhythms.patch(userId, id, {
      ...req,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) throw new NotFoundException('That rhythm is no longer here.');
    return updated;
  }

  /** Repeatable within a day, so several doings each land. Distinct from
   *  `update`, which is a metadata edit and never counts as a doing. */
  async tick(userId: string, id: string, day?: string): Promise<Rhythm> {
    const updated = await this.rhythms.tick(userId, id, day ?? today());
    if (!updated) throw new NotFoundException('That rhythm is no longer here.');
    return updated;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.rhythms.remove(userId, id);
  }

  /** Tracked rhythms ranked by staleness, weather-aware, then seeds from what
   *  the user has not tracked yet. */
  async suggestions(
    userId: string,
    date?: string,
  ): Promise<RhythmSuggestionsResponse> {
    const day = date ?? today();
    const [rhythms, profile] = await Promise.all([
      this.rhythms.listByUser(userId),
      this.profiles.get(userId),
    ]);
    let weather: WeatherSummary | undefined;
    if (profile?.location) {
      weather = await this.weather
        .forLocationOnDate(profile.location, day)
        .catch(() => undefined);
    }
    const ranked = rankRhythms(rhythms, day, { weather });
    const seeded = profile ? seedRhythmSuggestions(profile, rhythms) : [];
    const aiAvailable = !!this.config.get<string>('ANTHROPIC_API_KEY');
    return { aiAvailable, suggestions: [...ranked, ...seeded].slice(0, 12) };
  }
}
