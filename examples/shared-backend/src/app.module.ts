import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { AgentModule } from './agent/agent.module';
import { AlarmsModule } from './alarms/alarms.module';
import { AssetsModule } from './assets/assets.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { ComponentsModule } from './components/components.module';
import { DatasetsModule } from './datasets/datasets.module';
import { DatasourcesModule } from './datasources/datasources.module';
import { DemoModule } from './demo/demo.module';
import { HealthModule } from './health/health.module';
import { MaterialPackagesModule } from './material-packages/material-packages.module';
import { MaterialSandboxModule } from './material-sandbox/material-sandbox.module';
import { MetricsModule } from './metrics/metrics.module';
import { PrismaModule } from './prisma/prisma.module';
import { ScreenBundlesModule } from './screen-bundles/screen-bundles.module';
import { ScreensModule } from './screens/screens.module';
import { SqliteModule } from './sqlite/sqlite.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env.local', '.env'] }),
    PrismaModule,
    ScreensModule,
    ScreenBundlesModule,
    AgentModule,
    MetricsModule,
    // 宿主素材库：元数据 + 本地文件；Screen Document 只存 host_image 身份。
    AssetsModule,
    // 在线物料包：宿主只存储代码与 Manifest，不执行；前端 import 后热刷新 catalog。
    MaterialPackagesModule,
    // 组件库：原子组件草稿与组合；已发布的原子组件仍在 MaterialPackage。
    ComponentsModule,
    // L3 沙箱路由：按内容哈希存取沙箱文档，纯内存 LRU，不接触 Prisma。
    MaterialSandboxModule,
    // 数据源管理（台账 / 测试 / 预览 / 受管目录）。必须排在 DatasetsModule 之前：
    // 后者依赖它导出的 DatasourceRuntime（test/preview 与设计器查询共用同一份取数实现）。
    DatasourcesModule,
    DatasetsModule,
    // 演示端点（`/api/demo/press|roster`）：给「新建 REST 数据源」一个开箱可用的目标。
    DemoModule,
    // 实时告警演示（`/api/demo/alarms/stream`）：宿主适配层的参考实现，内存状态、无持久化。
    AlarmsModule,
    // SQLite 执行层：providers 里的 WorkshopSeedService 在启动时幂等生成演示库，
    // 因此 `dev` / `start` / `node dist/main.js` 四条入口都自动具备 workshop.db，无需手工脚本。
    SqliteModule,
    HealthModule,
  ],
  providers: [
    // 全局管道/过滤器/拦截器注册在模块里而非 main.ts：e2e 直接加载 AppModule 即可覆盖。
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
  ],
})
export class AppModule {}
