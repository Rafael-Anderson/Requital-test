import { IsBoolean } from 'class-validator';

export class UpdateMenuSettingsDto {
  @IsBoolean()
  hideEmptyMenuLinks: boolean;
}
