import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from './audit.service';

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('entity') entity?: string,
    @Query('adminEmail') adminEmail?: string,
    @Query('action') action?: string,
    @Query('q') q?: string,
  ) {
    return this.audit.list({ page, pageSize, entity, adminEmail, action, q });
  }
}
