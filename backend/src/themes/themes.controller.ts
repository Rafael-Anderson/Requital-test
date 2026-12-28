import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ThemesService } from './themes.service';
import { CreateThemeDto } from './dto/create-theme.dto';
import { PreviewTemplateDto } from './dto/preview-template.dto';
import { PublishThemeDto } from './dto/publish-theme.dto';
import { StarterClaimDto } from './dto/starter-claim.dto';
import { UpdateThemeDraftDto } from './dto/update-theme-draft.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

// Deliberately separate (plural `themes`) from the pre-existing singular
// `theme/` module, which keeps governing the legacy themesettings-backed
// site-settings/appearance-color/advanced tabs untouched — see
// ThemesService's own header comment. Admin-only, same reasoning as
// ThemeController: storefront branding is a business-level decision, not a
// branch-level one. Available to every shop immediately — not gated behind
// shop.dynamicThemeBuilderEnabled or any other flag.
@Roles('admin')
@Controller('themes')
export class ThemesController {
  constructor(private readonly themesService: ThemesService) {}

  @Get()
  list(@CurrentUser() ctx: TenantContext) {
    return this.themesService.list(ctx);
  }

  // Phase G0 — the built-in starter templates for the library picker
  // (preview metadata only). Declared before `@Get(':id')` so its
  // ParseIntPipe never sees the literal "templates".
  @Get('templates')
  listTemplates() {
    return this.themesService.listTemplates();
  }

  @Get('starter-claims')
  starterClaims(@CurrentUser() ctx: TenantContext) {
    return this.themesService.starterClaims(ctx);
  }

  @Post(':id/starter-claims')
  answerStarterClaim(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: StarterClaimDto,
  ) {
    return this.themesService.answerStarterClaim(ctx, id, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() ctx: TenantContext, @Param('id', ParseIntPipe) id: number) {
    return this.themesService.findOne(ctx, id);
  }

  @Post()
  create(@CurrentUser() ctx: TenantContext, @Body() dto: CreateThemeDto) {
    return this.themesService.create(ctx, dto);
  }

  @Post(':id/preview-token')
  issuePreviewToken(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.themesService.issuePreviewToken(ctx, id);
  }

  @Patch(':id')
  updateDraft(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateThemeDraftDto,
  ) {
    return this.themesService.updateDraft(ctx, id, dto);
  }

  @Post(':id/publish')
  publish(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PublishThemeDto,
  ) {
    return this.themesService.publish(ctx, id, dto.baseRevision);
  }

  @Post(':id/template-preview')
  previewTemplate(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PreviewTemplateDto,
  ) {
    return this.themesService.previewTemplate(ctx, id, dto);
  }

  @Get(':id/versions')
  listVersions(@CurrentUser() ctx: TenantContext, @Param('id', ParseIntPipe) id: number) {
    return this.themesService.listVersions(ctx, id);
  }

  @Get(':id/versions/:versionId')
  getVersion(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('versionId', ParseIntPipe) versionId: number,
  ) {
    return this.themesService.getVersion(ctx, id, versionId);
  }

  @Delete(':id')
  remove(@CurrentUser() ctx: TenantContext, @Param('id', ParseIntPipe) id: number) {
    return this.themesService.remove(ctx, id);
  }
}
