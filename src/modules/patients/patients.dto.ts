import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { Sex } from '../../generated/prisma/client.js';
import { NormalizeEmail, Trim } from '../auth/auth.dto.js';

const Phone = () =>
  Matches(/^\+?[0-9 -]{6,20}$/, { message: 'Enter a valid phone number' });
const BirthDate = () => (target: object, key: string) => {
  Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the date of birth' })(
    target,
    key,
  );
  IsISO8601({ strict: true }, { message: 'Enter a real date of birth' })(
    target,
    key,
  );
};

export class OwnProfileDto {
  @Trim()
  @Phone()
  phone!: string;

  @BirthDate()
  dateOfBirth!: string;

  @IsIn(Object.values(Sex))
  sex!: Sex;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  address?: string;
}

export class PatientDto extends OwnProfileDto {
  @Trim()
  @IsString()
  @Length(2, 100, { message: 'Enter the full name' })
  fullName!: string;
}

export class CreatePatientDto extends PatientDto {
  /** Sent after reception has looked at the similar records. */
  @IsOptional()
  @IsBoolean()
  confirmedNew?: boolean;
}

export class UpdatePatientDto extends PatientDto {
  @IsInt()
  version!: number;
}

export class SearchPatientsQuery extends PageQuery {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class LinkLoginDto {
  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address' })
  email!: string;
}
