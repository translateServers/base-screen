import { mkdirSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { UploadedAssetFile } from '../assets/asset.types';
import { hostAssetDir } from '../assets/assets.service';
import { resolveHostCase } from '../common/host-case';
import { HostCaseQueryDto } from '../common/host-case.dto';
import { ImportBundleQueryDto } from './dto/import-bundle.dto';
import { SCREEN_BUNDLE_MAX_BYTES, type ScreenBundleImportResult } from './screen-bundle.types';
import { ScreenBundlesService } from './screen-bundles.service';

const UPLOAD_TEMP_DIR = resolve(hostAssetDir(), '.uploads');
// multer 的 diskStorage 不会为缺失的 dest 建目录；模块加载时先建好，测试库和全新宿主都一致。
mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });

@ApiTags('screen-bundles')
@Controller('screens')
export class ScreenBundlesController {
  constructor(private readonly bundles: ScreenBundlesService) {}

  @Get(':id/bundle')
  @ApiOperation({ summary: '导出大屏资产包（zip：document + 在线物料 + 图片素材）' })
  @ApiResponse({ status: 200, description: 'application/zip' })
  async export(
    @Param('id') id: string,
    @Query() query: HostCaseQueryDto,
    @Res() response: Response,
  ): Promise<void> {
    const exported = await this.bundles.exportScreen(id, resolveHostCase(query.case));
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Length', exported.buffer.length);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="screen.bsasset.zip"; filename*=UTF-8''${encodeURIComponent(
        exported.fileName,
      )}`,
    );
    response.end(exported.buffer);
  }

  @Post('import-bundle')
  @ApiOperation({ summary: '导入大屏资产包（创建新屏，安装缺失在线物料，导入图片素材）' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      dest: UPLOAD_TEMP_DIR,
      limits: { fileSize: SCREEN_BUNDLE_MAX_BYTES, files: 1 },
    }),
  )
  async import(
    @UploadedFile() file: UploadedAssetFile | undefined,
    @Query() query: ImportBundleQueryDto,
  ): Promise<ScreenBundleImportResult> {
    if (file === undefined) {
      throw new BadRequestException({
        error: 'BUNDLE_INVALID',
        message: '请选择要导入的 .bsasset.zip 资产包。',
      });
    }
    try {
      const buffer = await readFile(file.path);
      return await this.bundles.importBundle({
        buffer,
        caseName: resolveHostCase(query.case),
        assetBaseUrl: query.assetBaseUrl,
      });
    } finally {
      await rm(file.path, { force: true });
    }
  }
}
