import { Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service.js';
import { sha256Bytes } from '../../common/crypto.js';
import { badRequest, notFound, stale } from '../../common/errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { imageType } from './image-type.js';
import type { AssetKind, BrandingDto, TextsDto } from './settings.dto.js';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Everything a page needs to draw itself. Public, so nothing secret here. */
  async site() {
    const [settings, texts, assets] = await Promise.all([
      this.prisma.siteSettings.findUniqueOrThrow({ where: { id: 1 } }),
      this.prisma.siteText.findMany(),
      this.prisma.brandAsset.findMany({ select: { kind: true, hash: true } }),
    ]);
    const { name, tagline, preset, colors, version } = settings;
    return {
      name,
      tagline,
      preset,
      colors,
      version,
      texts: Object.fromEntries(texts.map(({ key, value }) => [key, value])),
      // The hash changes with the image, so browsers may keep each one for ever.
      assets: Object.fromEntries(
        assets.map(({ kind, hash }) => [
          kind,
          `/api/site/assets/${kind}?v=${hash}`,
        ]),
      ),
    };
  }

  async asset(kind: AssetKind) {
    const asset = await this.prisma.brandAsset.findUnique({ where: { kind } });
    if (!asset) throw notFound('This image');
    return asset;
  }

  async saveBranding(
    actorId: string,
    { version, colors, ...dto }: BrandingDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.siteSettings.updateMany({
        where: { id: 1, version },
        data: { ...dto, colors: { ...colors }, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        actorId,
        action: 'BRANDING_CHANGED',
        entityType: 'site_settings',
      });
    });
    return this.site();
  }

  async saveTexts(actorId: string, { texts }: TextsDto) {
    await this.prisma.$transaction(async (tx) => {
      for (const { key, value } of texts) {
        if (value) {
          const data = { key, value };
          await tx.siteText.upsert({
            where: { key },
            create: data,
            update: data,
          });
        } else await tx.siteText.deleteMany({ where: { key } });
      }
      await this.audit.record(tx, {
        actorId,
        action: 'TEXTS_CHANGED',
        entityType: 'site_texts',
        details: { keys: texts.map(({ key }) => key) },
      });
    });
    return this.site();
  }

  async saveAsset(actorId: string, kind: AssetKind, file: unknown) {
    const data = Buffer.isBuffer(file) ? file : Buffer.alloc(0);
    const mime = imageType(data);
    if (!mime || (mime === 'image/x-icon' && kind !== 'favicon')) {
      throw badRequest(
        'WRONG_IMAGE',
        kind === 'favicon'
          ? 'Use a PNG, JPG, WEBP or ICO image.'
          : 'Use a PNG, JPG or WEBP image.',
      );
    }
    const row = {
      kind,
      mime,
      data: new Uint8Array(data),
      hash: sha256Bytes(data),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.brandAsset.upsert({ where: { kind }, create: row, update: row });
      await this.audit.record(tx, {
        actorId,
        action: 'IMAGE_CHANGED',
        entityType: 'brand_asset',
        entityId: kind,
      });
    });
    return this.site();
  }

  async removeAsset(actorId: string, kind: AssetKind) {
    await this.prisma.$transaction(async (tx) => {
      await tx.brandAsset.deleteMany({ where: { kind } });
      await this.audit.record(tx, {
        actorId,
        action: 'IMAGE_REMOVED',
        entityType: 'brand_asset',
        entityId: kind,
      });
    });
    return this.site();
  }
}
