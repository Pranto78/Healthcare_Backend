import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Put,
  Res,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  type AuthUser,
  CurrentUser,
  Public,
  RawUpload,
  Roles,
} from '../../common/auth.decorators.js';
import {
  ASSET_KINDS,
  type AssetKind,
  BrandingDto,
  TextsDto,
} from './settings.dto.js';
import { SettingsService } from './settings.service.js';

const KindPipe = new ParseEnumPipe(
  Object.fromEntries(ASSET_KINDS.map((kind) => [kind, kind])),
);

@ApiTags('settings')
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Public()
  @Get('site')
  @ApiOperation({ summary: 'Name, colours, texts and images of the site' })
  site() {
    return this.settings.site();
  }

  @Public()
  @Get('site/assets/:kind')
  @ApiOperation({ summary: 'Logo, small icon or favicon' })
  async asset(@Param('kind', KindPipe) kind: AssetKind, @Res() res: Response) {
    const { mime, data } = await this.settings.asset(kind);
    res
      .setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      .type(mime)
      .send(Buffer.from(data));
  }

  @Roles('ADMIN')
  @Put('settings/branding')
  @ApiOperation({ summary: 'Change name, tagline, preset and colours' })
  saveBranding(@CurrentUser() actor: AuthUser, @Body() dto: BrandingDto) {
    return this.settings.saveBranding(actor.id, dto);
  }

  @Roles('ADMIN')
  @Put('settings/texts')
  @ApiOperation({ summary: 'Change texts; an empty text resets it' })
  saveTexts(@CurrentUser() actor: AuthUser, @Body() dto: TextsDto) {
    return this.settings.saveTexts(actor.id, dto);
  }

  @Roles('ADMIN')
  @RawUpload()
  @Put('settings/assets/:kind')
  @ApiConsumes('application/octet-stream')
  @ApiOperation({ summary: 'Upload an image, up to 512 KB' })
  saveAsset(
    @CurrentUser() actor: AuthUser,
    @Param('kind', KindPipe) kind: AssetKind,
    @Body() file: unknown,
  ) {
    return this.settings.saveAsset(actor.id, kind, file);
  }

  @Roles('ADMIN')
  @Delete('settings/assets/:kind')
  @ApiOperation({ summary: 'Go back to the default image' })
  removeAsset(
    @CurrentUser() actor: AuthUser,
    @Param('kind', KindPipe) kind: AssetKind,
  ) {
    return this.settings.removeAsset(actor.id, kind);
  }
}
