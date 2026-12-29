-- AlterEnum
ALTER TYPE "PriceTier" ADD VALUE 'MARKETING_REPRESENTATIVE';
ALTER TYPE "PriceTier" ADD VALUE 'KARL_STORZ';

-- AlterTable
ALTER TABLE "products" ADD COLUMN "karlStorzCode" TEXT,
ADD COLUMN "priceEURKarlStorz" DECIMAL(12,2),
ADD COLUMN "priceUSDMarketing" DECIMAL(12,2);

-- A tabela nasce como o final em dólar mais 20%, sem centavos. Depois disso é independente.
UPDATE "products" SET "priceUSDMarketing" = CEIL("priceUSD" * 1.2) WHERE "priceUSD" IS NOT NULL;

-- AlterTable
ALTER TABLE "quote_items" ADD COLUMN "karlStorzCode" TEXT;
