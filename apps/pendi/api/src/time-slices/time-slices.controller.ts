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
  UseGuards,
} from '@nestjs/common';
import {
  CreateTimeSliceRequest,
  UpdateTimeSliceRequest,
  type TimeSlice,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { TimeSlicesService } from './time-slices.service';

/**
 * The manual door onto time slices (issue #180). It exists BEFORE any chat
 * tool does, which is the order AI.md requires: the form is the capability, a
 * tool would only ever be a faster way to fill the same fields.
 */
@Controller('time-slices')
@UseGuards(AuthGuard)
export class TimeSlicesController {
  constructor(private readonly slices: TimeSlicesService) {}

  /** Every slice, or just one container's when `containerId` is given. */
  @Get()
  async list(
    @CurrentUserId() userId: string,
    @Query('containerId') containerId?: string,
  ): Promise<TimeSlice[]> {
    return containerId
      ? this.slices.listByContainer(userId, containerId)
      : this.slices.list(userId);
  }

  @Post()
  async create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TimeSlice> {
    const parsed = CreateTimeSliceRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.slices.create(userId, parsed.data);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TimeSlice> {
    const parsed = UpdateTimeSliceRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.slices.update(userId, id, parsed.data);
  }

  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.slices.remove(userId, id);
    return { ok: true };
  }
}
