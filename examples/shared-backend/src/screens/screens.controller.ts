import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { resolveHostCase } from '../common/host-case';
import { HostCaseQueryDto } from '../common/host-case.dto';
import { CreateScreenDto } from './dto/create-screen.dto';
import { UpdateScreenDto } from './dto/update-screen.dto';
import type { ScreenShape, ScreenSummaryShape } from './screen.types';
import { ScreensService } from './screens.service';

@ApiTags('screens')
@Controller('screens')
export class ScreensController {
  constructor(private readonly screens: ScreensService) {}

  /** 归属案例走 `?case=`：三端各自只看到自己这一份，避免跨端引用独有物料的大屏串台。 */
  @Get()
  @ApiOperation({ summary: '大屏列表（不含 document），按案例归属隔离' })
  async list(
    @Query() query: HostCaseQueryDto,
  ): Promise<{ screens: readonly ScreenSummaryShape[] }> {
    return { screens: await this.screens.list(resolveHostCase(query.case)) };
  }

  @Post()
  @ApiOperation({ summary: '新建大屏（以起始文档初始化），归属指定案例' })
  async create(
    @Body() dto: CreateScreenDto,
    @Query() query: HostCaseQueryDto,
  ): Promise<{ screen: ScreenShape }> {
    return { screen: await this.screens.create(dto.name, resolveHostCase(query.case)) };
  }

  @Get(':id')
  @ApiOperation({ summary: '读取单个大屏（含 document）' })
  async get(@Param('id') id: string): Promise<{ screen: ScreenShape }> {
    return { screen: await this.screens.get(id) };
  }

  @Put(':id')
  @ApiOperation({ summary: '保存大屏（revision 乐观锁，成功后 +1）' })
  @ApiResponse({ status: 409, description: 'REVISION_CONFLICT：文档已被其他人更新' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateScreenDto,
  ): Promise<{ screen: ScreenShape }> {
    return { screen: await this.screens.update(id, dto.document, dto.revision) };
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除大屏' })
  async remove(@Param('id') id: string): Promise<{ ok: true }> {
    await this.screens.remove(id);
    return { ok: true };
  }
}
