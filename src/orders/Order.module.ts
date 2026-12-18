import { Module } from "@nestjs/common";
import { OrderService } from "./Order.service";
import { OrdersController } from "./CreateOrder.controller";
import { PrismaModule } from "src/prisma/prisma.module";
import { AuthModule } from "src/auth/auth.module";
import { TicketAssetModule } from "src/ticket-asset/ticket-asset.module";
import { MyTicketsController } from "./MyTickets.controller";
import { MyTicketsService } from "./MyTickets.service";
import { MyCheckoutsService } from "./MyCheckouts.service";
import { GiftService } from "./Gift.service";
import { GiftsController } from "./Gifts.controller";
import { PaymentsModule } from "src/payments/payments.module";

@Module({
    imports: [PrismaModule, AuthModule, TicketAssetModule, PaymentsModule],
    controllers: [OrdersController, MyTicketsController, GiftsController],
    providers: [OrderService, MyTicketsService, MyCheckoutsService, GiftService]
})
export class OrderModule{}