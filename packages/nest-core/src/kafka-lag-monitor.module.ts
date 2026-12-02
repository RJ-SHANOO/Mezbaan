import { Module, type DynamicModule } from "@nestjs/common";
import { KAFKA_LAG_MONITOR_OPTIONS, KafkaLagMonitorService, type KafkaLagMonitorOptions } from "./kafka-lag-monitor.service.js";

/** Requires KafkaModule.forRoot(...) to already be imported. Only
 * apps/worker should pass `autoStart: true`, same convention as every
 * other recurring job in this process. */
@Module({})
export class KafkaLagMonitorModule {
  static forRoot(options: KafkaLagMonitorOptions): DynamicModule {
    return {
      module: KafkaLagMonitorModule,
      providers: [KafkaLagMonitorService, { provide: KAFKA_LAG_MONITOR_OPTIONS, useValue: options }],
      exports: [KafkaLagMonitorService],
    };
  }
}
