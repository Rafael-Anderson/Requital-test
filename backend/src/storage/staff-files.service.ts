import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import type { TenantContext, UserRole } from '../common/tenant-context';
import { StorageService } from './storage.service';
import { extractShopIdFromKey } from './storage-key';
import {
  STAFF_UPLOAD_ROLES,
  staffFolderOf,
  uploadKey,
  type StaffUploadFolder,
} from './private-uploads';

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
};

// Files only staff may open. The address did not change when they got a sign-in,
// so everything stored earlier (a photo's address on an ingredient) still works.
@Injectable()
export class StaffFilesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly branchRoles: BranchRolesService,
  ) {}

  // Another shop's file, an unknown folder and a missing file are the same 404.
  async open(
    ctx: TenantContext,
    rawPath: string,
  ): Promise<{ bytes: Buffer; type: string }> {
    const key = uploadKey(rawPath);
    const folder = key === null ? null : staffFolderOf(key);
    const type = TYPES[/\.([a-z]+)$/.exec(key ?? '')?.[1] ?? ''];
    if (key === null || folder === null || !type) {
      throw new NotFoundException('File not found');
    }
    const roles: readonly UserRole[] = STAFF_UPLOAD_ROLES[folder];
    if (!roles.includes(ctx.role)) {
      throw new ForbiddenException('You cannot open this file');
    }
    if (folder === 'ingredients' && ctx.role === 'branch' && ctx.outletId) {
      await this.branchRoles.assertPermission(
        ctx,
        ctx.outletId,
        'ingredients.view',
      );
    }
    const owner =
      extractShopIdFromKey(key) ?? (await this.ownerOfOldFile(folder, key));
    const bytes =
      owner === ctx.shopId ? await this.storage.readStaffFile(key) : null;
    if (!bytes) throw new NotFoundException('File not found');
    return { bytes, type };
  }

  // Files from before shop folders have no shop in their name. The first row that
  // used the file says whose it is; a file nobody used stays closed.
  private async ownerOfOldFile(
    folder: StaffUploadFolder,
    key: string,
  ): Promise<number | null> {
    const url = `/uploads/${key}`;
    const [row] = await this.db.query<RowDataPacket[]>(
      folder === 'scans'
        ? `SELECT shopId FROM scanbatch WHERE imageUrl = ? ORDER BY id LIMIT 1`
        : `SELECT shopId FROM ingredient WHERE image = ? ORDER BY id LIMIT 1`,
      [url],
    );
    return row ? (row.shopId as number) : null;
  }
}
