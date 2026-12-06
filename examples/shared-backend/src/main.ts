import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { materialSandboxBodyParser } from './material-sandbox/material-sandbox-body.middleware';

async function bootstrap(): Promise<void> {
  // 关掉 Nest 自带的 100KB JSON 解析器：智能体的请求会带上完整的宿主物料目录与上一轮
  // 模型原文（修复轮常见 100KB 以上），大屏文档的守卫上限也有 2MB；默认限额会让这些
  // 请求在进入路由前就被 body-parser 拒绝，表现为一个没有业务错误码的 500。
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  // 让 SIGTERM / SIGINT 触发 Nest 的生命周期钩子：SQLite 执行器的子进程在
  // `OnModuleDestroy` 里 SIGKILL，没有这行时进程被杀会留下 runner 孤儿进程。
  app.enableShutdownHooks();
  // 前后端分离：三个前端跑在不同 dev server / 静态源上，按 origin 放行。
  app.enableCors();
  app.setGlobalPrefix('api');
  // L3 沙箱路由：PUT 体积上限 4MB，必须单独一个 raw body 中间件、只挂这一条路径前缀。
  // 它排在全局 JSON 解析器之前，流被它读完后 JSON 解析器会自动跳过。
  app.use('/api/material-sandbox', materialSandboxBodyParser);
  // 全局 JSON 限额与沙箱和文档守卫对齐：4MB 足够放下整份目录 + 修复上下文 + 大屏文档。
  app.useBodyParser('json', { limit: '4mb' });
  app.useBodyParser('urlencoded', { limit: '4mb', extended: true });

  const config = app.get(ConfigService);
  const port = Number(config.get<string>('PORT') ?? '3000');
  const swaggerDocument = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Base Screen Host API')
      .setDescription('Base Screen 全栈示例的共享后端：大屏文档存取与确定性 mock 指标数据。')
      .setVersion('0.0.0')
      .build(),
  );
  SwaggerModule.setup('api/docs', app, swaggerDocument);

  await app.listen(port);
  new Logger('bootstrap').log(
    `Host API listening on http://127.0.0.1:${port} (OpenAPI: /api/docs)`,
  );
}

void bootstrap();
