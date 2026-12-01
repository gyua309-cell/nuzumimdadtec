import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Client } from 'pg';
import { Observable, Subject, filter, interval, map, merge } from 'rxjs';
import { DbService } from '../../infrastructure/db/db.service';
import { env } from '../../config/env';

export interface RealtimeEnvelope {
  id: string;
  companyId: string;
  entityKey: string;
  action: 'MUTATION' | 'SYNC_PUSH' | 'TX_COMMIT' | 'HEARTBEAT';
  originTab?: string;
  version?: number;
  reason?: string;
  timestamp: string;
}

@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly events$ = new Subject<RealtimeEnvelope>();
  private listenClient: Client | null = null;
  private pgListening = false;

  constructor(private readonly db: DbService) {}

  async onModuleInit(): Promise<void> {
    DbService.setAfterCommitListener((info) => {
      this.publish({
        id: `rt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        companyId: info.companyId || '',
        entityKey: '*',
        action: 'TX_COMMIT',
        reason: info.reason,
        timestamp: new Date().toISOString(),
      });
    });

    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;

    try {
      const connStr = process.env.IDHAM_DB_URL_OVERRIDE ?? env().DATABASE_URL;
      if (!connStr) return;
      const isLocal = connStr.includes('localhost') || connStr.includes('127.0.0.1');
      const client = new Client({
        connectionString: connStr,
        ssl: isLocal ? false : { rejectUnauthorized: env().DB_SSL_REJECT_UNAUTHORIZED },
      });
      await client.connect();
      client.on('notification', (msg) => {
        if (msg.channel !== 'idham_realtime' || !msg.payload) return;
        try {
          const parsed = JSON.parse(msg.payload);
          this.publish({
            id: `pg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            companyId: String(parsed.companyId || ''),
            entityKey: String(parsed.entityKey || '*'),
            action: 'SYNC_PUSH',
            version: Number(parsed.version || 0),
            timestamp: String(parsed.updatedAt || new Date().toISOString()),
          });
        } catch {
          // ignore malformed notify payload
        }
      });
      client.on('error', (err) => {
        this.pgListening = false;
        this.logger.warn(`PostgreSQL LISTEN error: ${err.message}`);
      });
      await client.query('LISTEN idham_realtime');
      this.listenClient = client;
      this.pgListening = true;
      this.logger.log('PostgreSQL LISTEN/NOTIFY real-time channel active on "idham_realtime"');
    } catch (e: any) {
      this.logger.warn(`Realtime LISTEN skipped (offline/test DB): ${e?.message || e}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    DbService.setAfterCommitListener(null);
    if (this.listenClient) {
      await this.listenClient.end().catch(() => undefined);
      this.listenClient = null;
      this.pgListening = false;
    }
  }

  publish(ev: RealtimeEnvelope): void {
    this.events$.next(ev);
  }

  stream(companyId?: string): Observable<{ data: RealtimeEnvelope }> {
    const filtered$ = this.events$.pipe(
      filter((e) => !companyId || !e.companyId || e.companyId === companyId),
      map((data) => ({ data })),
    );
    const heartbeat$ = interval(20_000).pipe(
      map(() => ({
        data: {
          id: `hb-${Date.now()}`,
          companyId: companyId || '',
          entityKey: 'heartbeat',
          action: 'HEARTBEAT' as const,
          timestamp: new Date().toISOString(),
        },
      })),
    );
    return merge(filtered$, heartbeat$);
  }

  getStatus() {
    return {
      status: 'online',
      transport: 'SSE + Postgres LISTEN/NOTIFY',
      pgListening: this.pgListening,
      serverTime: new Date().toISOString(),
    };
  }

  async pushSyncState(
    companyId: string,
    body: {
      workspaceKey?: string;
      entities: Array<{ entityKey: string; payload: any[]; checksum?: string }>;
      originTab?: string;
      updatedBy?: string;
    },
  ) {
    const workspaceKey = body.workspaceKey || 'default';
    const updated: Array<{ entityKey: string; version: number; updatedAt: string }> = [];
    await this.db.tx(async () => {
      for (const item of body.entities) {
        const row = await this.db.one<{ version: string; updated_at: string }>(
          `INSERT INTO sys.sync_state (company_id, workspace_key, entity_key, payload, version, checksum, updated_by, updated_at)
           VALUES ($1, $2, $3, $4::jsonb, 1, $5, $6, now())
           ON CONFLICT (company_id, workspace_key, entity_key)
           DO UPDATE SET payload = EXCLUDED.payload,
                         version = sys.sync_state.version + 1,
                         checksum = EXCLUDED.checksum,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = now()
           RETURNING version::text, updated_at::text`,
          [
            companyId,
            workspaceKey,
            item.entityKey,
            JSON.stringify(item.payload ?? []),
            item.checksum ?? null,
            body.updatedBy ?? 'web-client',
          ],
        );
        const ver = Number(row?.version ?? 1);
        updated.push({
          entityKey: item.entityKey,
          version: ver,
          updatedAt: row?.updated_at ?? new Date().toISOString(),
        });
        this.publish({
          id: `push-${Date.now()}-${item.entityKey}`,
          companyId,
          entityKey: item.entityKey,
          action: 'SYNC_PUSH',
          originTab: body.originTab,
          version: ver,
          timestamp: new Date().toISOString(),
        });
      }
    }, { companyId, reason: 'Realtime sync push' });

    return { ok: true, workspaceKey, updated };
  }

  async pullSyncState(companyId: string, workspaceKey = 'default', since?: string) {
    const rows = await this.db.query<{
      entity_key: string;
      payload: any[];
      version: string;
      checksum: string | null;
      updated_at: string;
      updated_by: string | null;
    }>(
      `SELECT entity_key, payload, version::text, checksum, updated_at::text, updated_by
         FROM sys.sync_state
        WHERE company_id = $1 AND workspace_key = $2
          AND ($3::timestamptz IS NULL OR updated_at > $3::timestamptz)
        ORDER BY entity_key ASC`,
      [companyId, workspaceKey, since || null],
    );
    return {
      ok: true,
      workspaceKey,
      serverTime: new Date().toISOString(),
      entities: rows.map((r) => ({
        entityKey: r.entity_key,
        payload: r.payload,
        version: Number(r.version),
        checksum: r.checksum,
        updatedAt: r.updated_at,
        updatedBy: r.updated_by,
      })),
    };
  }
}
