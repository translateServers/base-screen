import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { DatasetsModule } from '../datasets/datasets.module';
import { MaterialPackagesModule } from '../material-packages/material-packages.module';
import { ScreensModule } from '../screens/screens.module';
import { ScreenBundlesController } from './screen-bundles.controller';
import { ScreenBundlesService } from './screen-bundles.service';

@Module({
  imports: [ScreensModule, AssetsModule, MaterialPackagesModule, DatasetsModule],
  controllers: [ScreenBundlesController],
  providers: [ScreenBundlesService],
})
export class ScreenBundlesModule {}
