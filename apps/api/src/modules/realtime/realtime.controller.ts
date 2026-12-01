import { Body, Controller, Get, Post, Query, Sse } from '@nestjs/common';
import { z } from 'zod';
import { activeCompanyId } from '../../shared/http/request';
import { ZodPipe } from '../../shared/http/zod.pipe';
import { NoCompany, Public } from '../iam/presentation/decorators';
import { RealtimeService } from './realtime.service';

const SyncPushSchema = z.object({
  workspaceKey: z.string().trim().min(1).max(80).optional().default('default'),
  originTab: z.string().trim().max(80).optional(),
  updatedBy: z.string().trim().max(120).optional(),
  entities: z.array(
    z.object({
      entityKey: z.string().trim().min(1).max(80),
      payload: z.array(z.any()),
      checksum: z.string().trim().max(120).optional(),
    }),
  ).min(1),
});

@Controller('realtime')
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  @Get('status')
  @Public()
  @NoCompany()
  status() {
    return this.realtime.getStatus();
  }

  @Sse('stream')
  @Public()
  @NoCompany()
  stream(@Query('companyId') companyId?: string) {
    return this.realtime.stream(companyId);
  }

  @Post('sync/push')
  push(@Body(new ZodPipe(SyncPushSchema)) body: z.infer<typeof SyncPushSchema>) {
    return this.realtime.pushSyncState(activeCompanyId(), body);
  }

  @Get('sync/pull')
  pull(@Query('workspaceKey') workspaceKey?: string, @Query('since') since?: string) {
    return this.realtime.pullSyncState(activeCompanyId(), workspaceKey || 'default', since);
  }
}
