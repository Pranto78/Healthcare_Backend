import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';

export class DoctorProfileDto {
  @Trim()
  @IsString()
  @Length(2, 80)
  specialty!: string;

  @IsInt()
  @Min(0)
  @Max(100_000_000)
  feeMinor!: number;
}

export class SlotsQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must look like 2026-12-29' })
  @IsISO8601({ strict: true })
  date!: string;
}

export class ScheduleDto {
  @IsUUID()
  branchId!: string;

  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @IsInt()
  @Min(0)
  @Max(1435)
  startMinute!: number;

  @IsInt()
  @Min(5)
  @Max(1440)
  endMinute!: number;

  @IsInt()
  @Min(5)
  @Max(240)
  slotMinutes!: number;
}

export class LeaveDto {
  @IsISO8601({ strict: true })
  startsAt!: string;

  @IsISO8601({ strict: true })
  endsAt!: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
