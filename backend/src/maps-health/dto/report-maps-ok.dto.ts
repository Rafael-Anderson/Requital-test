import { IsString, MaxLength } from 'class-validator';

export class ReportMapsOkDto {
  @IsString()
  @MaxLength(255)
  host: string;
}
