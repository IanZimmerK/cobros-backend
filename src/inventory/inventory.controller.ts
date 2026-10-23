import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { RequiresFeature } from '../subscriptions/subscription-access';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import {
  CreateProductDto,
  ProductsQuery,
  SaleDto,
  StockMoveDto,
  UpdateProductDto,
} from './dto/inventory.dto';
import { InventoryService } from './inventory.service';

const MANAGERS = [MemberRole.OWNER, MemberRole.ADMIN];
const FRONT_DESK = [...MANAGERS, MemberRole.RECEPTIONIST];

@UseGuards(JwtAuthGuard, TenantGuard)
@RequiresFeature('inventory')
@Controller('businesses/:businessId/inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('products')
  list(@Tenant() t: TenantContext, @Query() q: ProductsQuery) {
    return this.inventory.listProducts(t.businessId, q);
  }

  @Roles(...MANAGERS)
  @Post('products')
  create(@Tenant() t: TenantContext, @Body() dto: CreateProductDto) {
    return this.inventory.createProduct(t.businessId, dto);
  }

  @Roles(...MANAGERS)
  @Patch('products/:id')
  update(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.inventory.updateProduct(t.businessId, id, dto);
  }

  @Get('products/:id/movements')
  movements(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.inventory.movements(t.businessId, id);
  }

  @Roles(...FRONT_DESK)
  @Post('movements')
  move(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Body() dto: StockMoveDto,
  ) {
    return this.inventory.move(t.businessId, u.sub, dto);
  }

  @Roles(...FRONT_DESK)
  @Post('sales')
  sell(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Body() dto: SaleDto,
  ) {
    return this.inventory.sell(t.businessId, u.sub, dto);
  }
}
