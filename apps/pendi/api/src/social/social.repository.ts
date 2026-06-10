import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** A stored friendship row (direction = requester→addressee while pending). */
export interface FriendshipRow {
  requester: string;
  addressee: string;
  status: 'pending' | 'accepted';
  shareByRequester: boolean;
  shareByAddressee: boolean;
  createdAt: string;
}

/** A stored meetup proposal. */
export interface MeetupRow {
  id: string;
  proposer: string;
  invitee: string;
  date: string;
  startLocal: string;
  durationMin: number;
  title: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

/** Friendships use the composite NATURAL id [lowUserId, highUserId]. */
@Injectable()
export class FriendshipRepository extends BaseRepository {
  protected tableName = 'friendship';
  constructor(db: DbService) {
    super(db);
  }

  private pair(a: string, b: string): [string, string] {
    return [a, b].sort() as [string, string];
  }

  async between(a: string, b: string): Promise<FriendshipRow | null> {
    const [lo, hi] = this.pair(a, b);
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT requester, addressee, status, shareByRequester, shareByAddressee, createdAt
         FROM type::record('friendship', [$lo, $hi]);`,
      { lo, hi },
    );
    return (this.plain(rows?.[0]) as FriendshipRow | null) ?? null;
  }

  async save(row: FriendshipRow): Promise<void> {
    const [lo, hi] = this.pair(row.requester, row.addressee);
    await this.db.query(
      `UPSERT type::record('friendship', [$lo, $hi]) CONTENT $data;`,
      { lo, hi, data: row },
    );
  }

  async remove(a: string, b: string): Promise<void> {
    const [lo, hi] = this.pair(a, b);
    await this.db.query(`DELETE type::record('friendship', [$lo, $hi]);`, {
      lo,
      hi,
    });
  }

  async listFor(userId: string): Promise<FriendshipRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT requester, addressee, status, shareByRequester, shareByAddressee, createdAt
         FROM friendship WHERE requester = $uid OR addressee = $uid;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as FriendshipRow] : [];
    });
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(
      `DELETE friendship WHERE requester = $uid OR addressee = $uid;`,
      { uid: userId },
    );
  }
}

/** Meetups use normal surreal record ids. */
@Injectable()
export class MeetupRepository extends BaseRepository {
  protected tableName = 'meetup';
  constructor(db: DbService) {
    super(db);
  }

  async createRow(row: Omit<MeetupRow, 'id'>): Promise<MeetupRow> {
    const created = await this.create(row);
    return created as unknown as MeetupRow;
  }

  async byId(id: string): Promise<MeetupRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM meetup WHERE meta::id(id) = $mid LIMIT 1;`,
      { mid: id },
    );
    return (this.plain(rows?.[0]) as MeetupRow | null) ?? null;
  }

  async setStatus(id: string, status: MeetupRow['status']): Promise<void> {
    await this.db.query(
      `UPDATE meetup MERGE { status: $status } WHERE meta::id(id) = $mid;`,
      { status, mid: id },
    );
  }

  async listFor(userId: string): Promise<MeetupRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM meetup
        WHERE proposer = $uid OR invitee = $uid
        ORDER BY createdAt DESC LIMIT 100;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MeetupRow] : [];
    });
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(
      `DELETE meetup WHERE proposer = $uid OR invitee = $uid;`,
      { uid: userId },
    );
  }
}
