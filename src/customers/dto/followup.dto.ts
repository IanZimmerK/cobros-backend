import {
  IsIn,
  IsString,
  MaxLength,
  Matches,
  ValidateIf,
  IsISO8601,
} from 'class-validator';
export class FollowupDto {
  @IsIn(['call', 'message', 'agreement', 'promise']) kind!: string;
  @IsString() @MaxLength(500) @Matches(/\S/) note!: string;
  @ValidateIf(
    (d: FollowupDto) => d.kind === 'promise' || d.promisedOn !== undefined,
  )
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  promisedOn?: string;
}
