import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { AppointmentStatus } from '../../generated/prisma/client.js';
import { Trim } from '../auth/auth.dto.js';

export class BookDto {
  @IsUUID()
  doctorId!: string;

  @IsISO8601({ strict: true })
  startsAt!: string;

  /** Only for staff. A patient always books for themselves. */
  @IsOptional()
  @IsUUID()
  patientId?: string;
}

export class VersionDto {
  @IsInt()
  version!: number;
}

export class RescheduleDto extends VersionDto {
  @IsUUID()
  doctorId!: string;

  @IsISO8601({ strict: true })
  startsAt!: string;
}

export class ListAppointmentsQuery extends PageQuery {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date?: string;

  @IsOptional()
  @IsUUID()
  doctorId?: string;

  @IsOptional()
  @IsIn(Object.values(AppointmentStatus))
  status?: AppointmentStatus;
}

export class QueueQuery {
  @IsUUID()
  doctorId!: string;

  @IsUUID()
  branchId!: string;
}

export class CallNextDto extends QueueQuery {
  /** The visit the screen shows as current. Stops a double click from skipping. */
  @ValidateIf((dto: CallNextDto) => dto.currentId !== null)
  @IsUUID()
  currentId!: string | null;
}

export const QUEUE_ACTIONS = [
  'check-in',
  'skip',
  'return',
  'no-show',
  'complete',
] as const;
export type QueueAction = (typeof QUEUE_ACTIONS)[number];

export class QueueActionDto extends VersionDto {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(4000)
  note?: string;
}
