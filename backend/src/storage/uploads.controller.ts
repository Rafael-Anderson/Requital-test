import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { StaffFilesService } from './staff-files.service';
import { StorageService } from './storage.service';
import { DeleteUploadDto } from './dto/delete-upload.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

// Shared delete surface for every image upload endpoint (products,
// collections, templates, ingredients, theme, bio-links, shop, seo, scan)
// — same "one shared thing, parameterized by call site" shape
// createImageUploadOptions already used for uploads themselves. Same
// admin-only tier every one of those upload endpoints already is (see each
// controller's own @Roles). `key` (the storage key, from a previous
// upload's response) rather than a numeric id — there's no DB row backing
// an upload on its own; ownership is verified by reading the shopId
// embedded in the key itself (see StorageService.deleteImage), which is
// also why a cross-shop key request 404s instead of 403ing — never confirm
// another shop's file exists at all.
@Roles('admin', 'manager')
@Controller('uploads')
export class UploadsController {
  constructor(
    private readonly storageService: StorageService,
    private readonly staffFiles: StaffFilesService,
  ) {}

  // A file only staff may open, at the address it always had. main.ts answers the
  // files shoppers see before this. A list shows many photos at once, so these
  // reads are outside the per-minute limit; they need a sign-in anyway.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @SkipThrottle()
  @Get('*path')
  @Header('Cache-Control', 'private, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cross-Origin-Resource-Policy', 'same-site')
  async open(@CurrentUser() ctx: TenantContext, @Req() req: Request) {
    const file = await this.staffFiles.open(
      ctx,
      req.path.replace(/^\/uploads/, ''),
    );
    return new StreamableFile(file.bytes, { type: file.type });
  }

  @Delete()
  async delete(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: DeleteUploadDto,
  ) {
    await this.storageService.deleteImage(ctx.shopId, dto.key);
    return { success: true };
  }
}
