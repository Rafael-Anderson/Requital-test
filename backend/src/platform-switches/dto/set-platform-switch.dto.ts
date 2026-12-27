import { IsBoolean } from 'class-validator';

export class SetPlatformSwitchDto {
  @IsBoolean()
  enabled!: boolean;
}
