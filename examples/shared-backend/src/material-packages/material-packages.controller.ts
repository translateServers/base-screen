import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  SaveMaterialPackageDto,
  SetMaterialPackageVisibilityDto,
  UpdateMaterialPackageDto,
} from './dto/material-package.dto';
import type { MaterialPackageShape } from './material-package.types';
import { MaterialPackagesService } from './material-packages.service';

@ApiTags('material-packages')
@Controller('material-packages')
export class MaterialPackagesController {
  constructor(private readonly packages: MaterialPackagesService) {}

  /**
   * 兼容别名：旧的混合列表已退役，这里等价于 vanilla 案例视图（非框架源码包）。
   * 新代码必须使用 `case/vanilla|vue|react` 三个独立接口（ADR-0119 跨案例隔离）。
   */
  @Get()
  @ApiOperation({ summary: '兼容别名：等价于 case/vanilla；新代码请用三端接口' })
  async list(): Promise<{ packages: readonly MaterialPackageShape[] }> {
    return { packages: await this.packages.listCase('vanilla') };
  }

  @Get('case/vanilla')
  @ApiOperation({ summary: 'Vanilla 案例的线上组件（L1/L2/L3，不含任何框架源码包）' })
  async listVanilla(): Promise<{ packages: readonly MaterialPackageShape[] }> {
    return { packages: await this.packages.listCase('vanilla') };
  }

  @Get('case/vue')
  @ApiOperation({ summary: 'Vue 案例的线上组件（vue-sfc 包 + 框架中立历史包）' })
  async listVue(): Promise<{ packages: readonly MaterialPackageShape[] }> {
    return { packages: await this.packages.listCase('vue') };
  }

  @Get('case/react')
  @ApiOperation({ summary: 'React 案例的线上组件（react-tsx 包 + 框架中立历史包）' })
  async listReact(): Promise<{ packages: readonly MaterialPackageShape[] }> {
    return { packages: await this.packages.listCase('react') };
  }

  @Get('public-key')
  @ApiOperation({
    summary: 'L3 隔离代码物料发布签名的公钥（ECDSA P-256 JWK，ADR-0117 D11，可安全公开）',
  })
  publicKey(): { readonly jwk: Record<string, unknown> } {
    return { jwk: this.packages.publicKeyJwk() };
  }

  @Post()
  @ApiOperation({ summary: '新建在线物料包（type 必须使用 host.online.*）' })
  @ApiResponse({ status: 409, description: 'MATERIAL_TYPE_EXISTS' })
  async create(@Body() dto: SaveMaterialPackageDto): Promise<{ package: MaterialPackageShape }> {
    return { package: await this.packages.create(dto) };
  }

  @Put(':id')
  @ApiOperation({ summary: '更新在线物料包（type 不可改，revision 乐观锁）' })
  @ApiResponse({ status: 409, description: 'REVISION_CONFLICT / MATERIAL_TYPE_IMMUTABLE' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateMaterialPackageDto,
  ): Promise<{ package: MaterialPackageShape }> {
    return { package: await this.packages.update(id, dto) };
  }

  @Patch(':id/visibility')
  @ApiOperation({ summary: '上架/下架（只改 Manifest.libraryVisible，保留代码与 tagName）' })
  async setVisibility(
    @Param('id') id: string,
    @Body() dto: SetMaterialPackageVisibilityDto,
  ): Promise<{ package: MaterialPackageShape }> {
    return { package: await this.packages.setVisibility(id, dto.visible) };
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除在线物料包（被大屏引用时 409 + refScreens）' })
  @ApiResponse({ status: 409, description: 'MATERIAL_IN_USE（带 refScreens）' })
  async remove(@Param('id') id: string): Promise<{ deleted: true; id: string }> {
    return this.packages.remove(id);
  }
}
