import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AgentGenerateDto } from './agent-generate.dto';

/** 候选不创建大屏；图片素材权限按当前 screenId 在后端重新读取。 */
export class AgentCandidateDto extends PickType(AgentGenerateDto, [
  'catalog',
  'references',
] as const) {
  /**
   * 设计器里用户的原话：与 `/agent/act` 的 `text` 同一上限（1200）。修复轮也走这里，
   * 沿用 `/agent/generate` 的 120 字主题上限会让长指令的修复请求直接 400。
   */
  @ApiProperty({ description: '用户原话（整屏指令）', minLength: 2, maxLength: 1200 })
  @IsString()
  @MinLength(2)
  @MaxLength(1200)
  topic!: string;

  @ApiProperty({ description: '当前编辑大屏 ID，用于读取可访问图片素材' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  screenId!: string;

  @ApiPropertyOptional({
    description:
      '前端校验或引擎拒绝后的一次修复：上一轮的 repairContext.output 与按 IR 路径整理的诊断',
  })
  @IsOptional()
  @IsObject()
  repair?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: '参考图素材 id（最多 3 张）；修复轮也要重新带上，模型才能继续照着图修',
    type: 'array',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  referenceImages?: string[];
}
