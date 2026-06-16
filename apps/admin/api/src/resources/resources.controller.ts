import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import type { RecordKey } from '../db/plain';
import { ADMIN_RESOURCE_META } from './registry';
import { ResourcesService, type ListQuery } from './resources.service';

/** A record key is a string/number, or a non-empty array of those (composite). */
function isRecordKey(v: unknown): v is RecordKey {
  if (typeof v === 'string' || typeof v === 'number') return true;
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((e) => typeof e === 'string' || typeof e === 'number')
  );
}

/**
 * The record key travels as a JSON-encoded query param so composite ids
 * (arrays) survive intact and ids containing slashes never touch the path. The
 * parsed value is validated so malformed keys (objects, booleans, null) return
 * 400 instead of reaching the database.
 */
function parseKey(raw?: string): RecordKey {
  if (raw == null || raw === '') throw new BadRequestException('Missing key');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw; // tolerate a bare (unquoted) string key
  }
  if (!isRecordKey(parsed)) {
    throw new BadRequestException('Invalid record key');
  }
  return parsed;
}

@Controller()
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  /** The registry — drives the web's generic tables and forms. */
  @Get('meta')
  meta() {
    return ADMIN_RESOURCE_META;
  }

  @Get('resources/:table')
  list(@Param('table') table: string, @Query() query: ListQuery) {
    return this.resources.list(table, query);
  }

  @Post('resources/:table')
  create(
    @Param('table') table: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminContext,
  ) {
    return this.resources.create(table, body, admin);
  }

  @Get('resources/:table/item')
  get(@Param('table') table: string, @Query('key') key: string) {
    return this.resources.get(table, parseKey(key));
  }

  @Patch('resources/:table/item')
  update(
    @Param('table') table: string,
    @Query('key') key: string,
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminContext,
  ) {
    return this.resources.update(table, parseKey(key), body, admin);
  }

  @Delete('resources/:table/item')
  remove(
    @Param('table') table: string,
    @Query('key') key: string,
    @CurrentAdmin() admin: AdminContext,
  ) {
    return this.resources.remove(table, parseKey(key), admin);
  }
}
