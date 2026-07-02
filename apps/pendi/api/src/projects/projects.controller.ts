import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateProjectRequest,
  CreateProjectStepRequest,
  LogProjectStepRequest,
  ReorderProjectStepsRequest,
  ReorderProjectsRequest,
  UpdateProjectRequest,
  UpdateProjectStepRequest,
  type Project,
  type ProjectDetail,
  type ProjectListItem,
  type ProjectStep,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { ProjectsService } from './projects.service';

@Controller('projects')
@UseGuards(AuthGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  async list(@CurrentUserId() userId: string): Promise<ProjectListItem[]> {
    return this.projects.list(userId);
  }

  /** Drag-to-reorder: positions in `ids` become each project's sortOrder. */
  @Post('reorder')
  async reorder(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = ReorderProjectsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.projects.reorder(userId, parsed.data.ids);
    return { ok: true };
  }

  @Post()
  async create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectDetail> {
    const parsed = CreateProjectRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.create(userId, parsed.data);
  }

  @Get(':id')
  async detail(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<ProjectDetail> {
    return this.projects.detail(userId, id);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Project> {
    const parsed = UpdateProjectRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.update(userId, id, parsed.data);
  }

  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.remove(userId, id);
    return { ok: true };
  }

  /** Drag-to-reorder one project's steps (topology still wins at schedule time). */
  @Post(':id/steps/reorder')
  async reorderSteps(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = ReorderProjectStepsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.projects.reorderSteps(userId, id, parsed.data.ids);
    return { ok: true };
  }

  @Post(':id/steps')
  async addStep(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectStep> {
    const parsed = CreateProjectStepRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.addStep(userId, id, parsed.data);
  }

  @Patch(':id/steps/:sid')
  async updateStep(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectStep> {
    const parsed = UpdateProjectStepRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.updateStep(userId, id, sid, parsed.data);
  }

  @Delete(':id/steps/:sid')
  async removeStep(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.removeStep(userId, id, sid);
    return { ok: true };
  }

  /** Log minutes and/or mark a step done — returns the fresh detail (the
   *  schedule and health recompute on every read). */
  @Post(':id/steps/:sid/log')
  async logStep(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectDetail> {
    const parsed = LogProjectStepRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.logStep(userId, id, sid, parsed.data);
  }
}
