import { IsBoolean, IsOptional } from 'class-validator';

export class TakeAnywayDto {
  // Staff saw that the date is full, closed or too soon, and takes it anyway.
  @IsOptional()
  @IsBoolean()
  allowOverLimit?: boolean;
}
