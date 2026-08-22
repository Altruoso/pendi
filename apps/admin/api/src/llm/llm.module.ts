import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';

@Module({
  imports: [AuditModule],
  controllers: [LlmController],
  providers: [LlmService],
})
export class LlmModule {}
