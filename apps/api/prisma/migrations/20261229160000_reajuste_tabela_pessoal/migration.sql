-- CreateTable
CREATE TABLE "personal_price_adjustment_items" (
    "adjustmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "before" DECIMAL(12,2) NOT NULL,
    "after" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "personal_price_adjustment_items_pkey" PRIMARY KEY ("adjustmentId","userId","productId")
);

-- AddForeignKey
ALTER TABLE "personal_price_adjustment_items" ADD CONSTRAINT "personal_price_adjustment_items_adjustmentId_fkey" FOREIGN KEY ("adjustmentId") REFERENCES "price_adjustments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
