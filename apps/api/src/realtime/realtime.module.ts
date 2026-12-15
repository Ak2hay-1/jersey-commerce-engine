import { Global, Module, forwardRef } from '@nestjs/common';
import { PosModule } from '../pos/pos.module';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

@Global()
@Module({
  imports: [forwardRef(() => PosModule)],
  providers: [RealtimeService, RealtimeGateway],
  exports: [RealtimeService],
})
export class RealtimeModule {}
