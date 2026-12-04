import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

/**
 * 案例隔离 query：三端读写自己的大屏与组件库时显式声明 `?case=vanilla|vue|react`。
 *
 * 全局 `forbidNonWhitelisted` 已开启，声明这个字段既让 `case` 通过白名单，也让未知参数被拒成
 * 400；取值合法性不在这里判，交给 `resolveHostCase` 归一（非法或缺省回落默认端），与
 * `MaterialPackagesService` 的 case 视图保持同一套宽松规则——多端共用同一份契约，改一处即可。
 */
export class HostCaseQueryDto {
  @ApiProperty({
    required: false,
    enum: ['vanilla', 'vue', 'react'],
    description: '案例宿主归属；缺省按 vanilla 处理',
  })
  @IsOptional()
  @IsString()
  case?: string;
}
