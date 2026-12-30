import { Module } from '@nestjs/common';
import { SyncModule } from '../sync/sync.module';
import { BibleTranslationsController } from './bible-translations.controller';
import { BibleTranslationsService } from './bible-translations.service';

@Module({
  imports: [SyncModule],
  controllers: [BibleTranslationsController],
  providers: [BibleTranslationsService],
})
export class BibleModule {}
