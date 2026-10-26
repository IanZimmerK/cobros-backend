-- Índices para consultar los ítems y movimientos de un pedido sin recorrer toda la tabla.
CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");
CREATE INDEX "CashMovement_orderId_idx" ON "CashMovement"("orderId");
