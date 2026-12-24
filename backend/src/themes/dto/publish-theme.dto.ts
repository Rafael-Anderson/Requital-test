import { IsInt, IsOptional } from 'class-validator';

export class PublishThemeDto {
  // Publish only if this is still the draft the merchant is looking at.
  @IsOptional()
  @IsInt()
  baseRevision?: number;
}
