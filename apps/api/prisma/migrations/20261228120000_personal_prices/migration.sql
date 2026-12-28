-- AlterEnum
ALTER TYPE "PriceTier" ADD VALUE 'PERSONAL_DISTRIBUTOR';

-- CreateTable
CREATE TABLE "personal_prices" (
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "priceUSD" DECIMAL(12,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "personal_prices_pkey" PRIMARY KEY ("userId","productId")
);

-- AddForeignKey
ALTER TABLE "personal_prices" ADD CONSTRAINT "personal_prices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "personal_prices" ADD CONSTRAINT "personal_prices_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
