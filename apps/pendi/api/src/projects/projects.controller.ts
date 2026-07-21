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
  AddProjectMembersRequest,
  AssignProjectStepRequest,
  CreateProjectCadenceRequest,
  CreateProjectRequest,
  CreateProjectStepRequest,
  LogProjectStepRequest,
  ReorderProjectStepsRequest,
  ReorderProjectsRequest,
  UpdateProjectCadenceRequest,
  UpdateProjectMemberRequest,
  UpdateProjectRequest,
  UpdateProjectStepRequest,
  type Project,
  type ProjectCadence,
  type ProjectDetail,
  type ProjectInvite,
  type ProjectHandoff,
  type ProjectListItem,
  type ProjectMembersDetail,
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

  /** Pending invites for me — answer with accept or decline below. */
  @Get('invites')
  async invites(@CurrentUserId() userId: string): Promise<ProjectInvite[]> {
    return this.projects.listInvites(userId);
  }

  /** Steps handed to me awaiting my yes — consent before workload. */
  @Get('handoffs')
  async handoffs(@CurrentUserId() userId: string): Promise<ProjectHandoff[]> {
    return this.projects.listHandoffs(userId);
  }

  @Post(':id/steps/:sid/handoff/accept')
  async acceptHandoff(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.acceptHandoff(userId, id, sid);
    return { ok: true };
  }

  @Post(':id/steps/:sid/handoff/decline')
  async declineHandoff(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.declineHandoff(userId, id, sid);
    return { ok: true };
  }

  @Post(':id/invite/accept')
  async acceptInvite(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.acceptInvite(userId, id);
    return { ok: true };
  }

  @Post(':id/invite/decline')
  async declineInvite(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.declineInvite(userId, id);
    return { ok: true };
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

  // ── Cadences (recurring work — a standing charge on capacity, not a step) ──

  /** The project's standing work. Members may look; only the owner may change. */
  @Get(':id/cadences')
  async cadences(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<ProjectCadence[]> {
    return this.projects.listCadences(userId, id);
  }

  @Post(':id/cadences')
  async addCadence(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectCadence> {
    const parsed = CreateProjectCadenceRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.addCadence(userId, id, parsed.data);
  }

  @Patch(':id/cadences/:cid')
  async updateCadence(
    @Param('id') id: string,
    @Param('cid') cid: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectCadence> {
    const parsed = UpdateProjectCadenceRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.updateCadence(userId, id, cid, parsed.data);
  }

  @Delete(':id/cadences/:cid')
  async removeCadence(
    @Param('id') id: string,
    @Param('cid') cid: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.removeCadence(userId, id, cid);
    return { ok: true };
  }

  // ── Group members (hosted layer — the division is engine math, never AI) ──

  /** Roster (owner first) + the deterministic division proposal, when it
   *  applies. Members may look. */
  @Get(':id/members')
  async members(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<ProjectMembersDetail> {
    return this.projects.membersDetail(userId, id);
  }

  /** Add accepted friends as members (owner only) — returns the fresh roster. */
  @Post(':id/members')
  async addMembers(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectMembersDetail> {
    const parsed = AddProjectMembersRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.addMembers(userId, id, parsed.data);
  }

  /** Tune a member's capacity/working days/time off/skills (self or owner). */
  @Patch(':id/members/:userId')
  async updateMember(
    @Param('id') id: string,
    @Param('userId') targetId: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectMembersDetail> {
    const parsed = UpdateProjectMemberRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.updateMember(userId, id, targetId, parsed.data);
  }

  /** Owner removes anyone; a member leaves by removing themselves. */
  @Delete(':id/members/:userId')
  async removeMember(
    @Param('id') id: string,
    @Param('userId') targetId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.projects.removeMember(userId, id, targetId);
    return { ok: true };
  }

  /** Assign or clear a step (owner or member) — the manual pick always wins
   *  over the computed division; returns the recomputed detail. */
  @Post(':id/steps/:sid/assign')
  async assignStep(
    @Param('id') id: string,
    @Param('sid') sid: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProjectDetail> {
    const parsed = AssignProjectStepRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.projects.assignStep(userId, id, sid, parsed.data);
  }
}
