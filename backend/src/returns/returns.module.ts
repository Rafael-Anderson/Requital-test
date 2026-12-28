import { Module } from '@nestjs/common';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';
import { MoneyBackController } from './money-back.controller';
import { MoneyBackService } from './money-back.service';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { ProductsModule } from '../products/products.module';
import { BranchRolesModule } from '../branch-roles/branch-roles.module';
import { StoreCreditModule } from '../store-credit/store-credit.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';

@Module({
  imports: [
    OrdersModule,
    PaymentsModule,
    AuditLogModule,
    GiftCardsModule,
    ProductsModule,
    BranchRolesModule,
    StoreCreditModule,
    LoyaltyModule,
  ],
  controllers: [ReturnsController, MoneyBackController],
  providers: [ReturnsService, MoneyBackService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
