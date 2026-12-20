import { Injectable, NotFoundException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { FeaturesService } from '../features/features.service';
import {
  integrationReadiness,
  type IntegrationReadiness,
} from './integration-readiness';

// Reads one shop's flags and Slider account id, then applies the pure rules in
// integration-readiness.ts. Read-only.
@Injectable()
export class IntegrationReadinessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
  ) {}

  async forShop(shopId: number): Promise<IntegrationReadiness[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT sliderAccountId FROM shop WHERE id = ?`,
      [shopId],
    );
    if (!rows[0]) throw new NotFoundException('Shop not found');
    const flags = await this.features.getFlags(shopId);
    return integrationReadiness({
      flags,
      sliderAccountId: (rows[0].sliderAccountId as string | null) || null,
    });
  }

  // What a shop's own admin may see: no staff warnings, no setting names.
  async forShopAdmin(shopId: number) {
    return (await this.forShop(shopId)).map((r) => ({
      key: r.key,
      name: r.name,
      ready: r.ready,
      missing: r.missing,
      message: r.shopMessage,
    }));
  }
}
