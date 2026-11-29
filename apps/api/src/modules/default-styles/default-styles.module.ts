import { Module } from '@nestjs/common';
import { SyncModule } from '../sync/sync.module';
import { DefaultStylesController } from './default-styles.controller';
import { DefaultStylesService } from './default-styles.service';

@Module({
  imports: [SyncModule],
  controllers: [DefaultStylesController],
  providers: [DefaultStylesService],
})
export class DefaultStylesModule {}
