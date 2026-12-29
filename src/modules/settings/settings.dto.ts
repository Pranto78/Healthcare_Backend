import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsHexColor,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';

export const ASSET_KINDS = ['logo', 'icon', 'favicon'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

// The colours become CSS on every page, so only #rrggbb is accepted.
const Color = () => (target: object, key: string) => {
  IsOptional()(target, key);
  IsHexColor()(target, key);
  Matches(/^#[0-9a-f]{6}$/i, { message: `${key} must look like #e3b94f` })(
    target,
    key,
  );
};

export class ColorsDto {
  @Color() bg?: string;
  @Color() surface?: string;
  @Color() text?: string;
  @Color() muted?: string;
  @Color() silver?: string;
  @Color() accent?: string;
}

export class BrandingDto {
  @Trim()
  @IsString()
  @Length(2, 60)
  name!: string;

  @Trim()
  @IsString()
  @MaxLength(120)
  tagline!: string;

  @IsIn(['fresh-green', 'black-silver', 'gold-silver'])
  preset!: string;

  @ValidateNested()
  @Type(() => ColorsDto)
  colors!: ColorsDto;

  @IsInt()
  version!: number;
}

class TextDto {
  @Matches(/^[a-z][a-zA-Z0-9.]{1,60}$/)
  key!: string;

  /** An empty value goes back to the default text. */
  @Trim()
  @IsString()
  @MaxLength(500)
  value!: string;
}

export class TextsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => TextDto)
  texts!: TextDto[];
}
