import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { HostCaseQueryDto } from '../../common/host-case.dto';

export class ImportBundleQueryDto extends HostCaseQueryDto {
  /**
   * 目标宿主的 API Base，用于把画布背景里的素材 URL 重写到当前宿主。
   * 只接受 `/` 开头相对路径或 http(s) 地址；不传时用 `/api`。
   */
  @ApiPropertyOptional({
    description: '目标宿主 API Base（例如 /api 或 https://host/api）',
    maxLength: 512,
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  assetBaseUrl?: string;
}
