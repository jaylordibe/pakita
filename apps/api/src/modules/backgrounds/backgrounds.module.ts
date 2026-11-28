import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { SyncModule } from '../sync/sync.module';
import { BackgroundsController } from './backgrounds.controller';
import { BackgroundsService } from './backgrounds.service';

@Module({
  imports: [SyncModule, MediaModule],
  controllers: [BackgroundsController],
  providers: [BackgroundsService],
})
export class BackgroundsModule {}
