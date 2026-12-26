import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { tableUploadOptions } from '../common/csv-upload.config';
import type { TenantContext } from '../common/tenant-context';
import {
  EntityTranslationsQueryDto,
  ListTranslationsQueryDto,
  SaveTranslationsDto,
} from './dto/translations.dto';
import { CSV_HEADERS, TranslationsService } from './translations.service';

const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;

@Roles('admin', 'manager')
@Controller('translations')
export class TranslationsController {
  constructor(private readonly translations: TranslationsService) {}

  @Get('summary')
  summary(@CurrentUser() ctx: TenantContext) {
    return this.translations.summary(ctx);
  }

  @Get()
  list(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListTranslationsQueryDto,
  ) {
    return this.translations.list(ctx, query);
  }

  @Get('entity')
  forEntity(
    @CurrentUser() ctx: TenantContext,
    @Query() query: EntityTranslationsQueryDto,
  ) {
    return this.translations.forEntity(ctx, query.type, query.id);
  }

  @Put()
  save(@CurrentUser() ctx: TenantContext, @Body() dto: SaveTranslationsDto) {
    return this.translations.save(ctx, dto.items);
  }

  @Get('export')
  async export(@CurrentUser() ctx: TenantContext, @Res() res: Response) {
    const rows = await this.translations.exportRows(ctx);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="arabic.csv"');
    // The mark at the start makes Excel read the Arabic as Arabic.
    res.send(
      `\ufeff${[[...CSV_HEADERS], ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`,
    );
  }

  @Post('import/preview')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  preview(
    @CurrentUser() ctx: TenantContext,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.translations.importFile(ctx, file, false);
  }

  @Post('import/confirm')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  confirm(
    @CurrentUser() ctx: TenantContext,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.translations.importFile(ctx, file, true);
  }
}
