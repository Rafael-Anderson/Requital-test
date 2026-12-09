import { IsBoolean } from 'class-validator';

export class UpdateUrlRedirectSettingsDto {
  // Redirect old-website URLs to a product or collection with the exact same
  // slug when no redirect row matches (default on).
  @IsBoolean()
  autoRedirectOldUrls!: boolean;
}
