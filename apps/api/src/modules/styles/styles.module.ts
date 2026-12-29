import { Module } from '@nestjs/common';
import { SyncModule } from '../sync/sync.module';
import { DefaultStylesController } from './default-styles.controller';
import { DefaultStylesService } from './default-styles.service';
import { StylesController } from './styles.controller';
import { StylesService } from './styles.service';

@Module({
  imports: [SyncModule],
  controllers: [StylesController, DefaultStylesController],
  providers: [StylesService, DefaultStylesService],
  exports: [StylesService],
})
export class StylesModule {}
