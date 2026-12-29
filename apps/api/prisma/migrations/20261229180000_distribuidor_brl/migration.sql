-- AlterTable
ALTER TABLE "products" ADD COLUMN "priceBRLDistributor" DECIMAL(12,2);

-- A tabela nasce como o final em real dividido por 1,4, sem centavos. Depois disso é independente.
UPDATE "products" SET "priceBRLDistributor" = CEIL("priceBRL" / 1.4)
WHERE "priceBRL" IS NOT NULL AND NOT ('Equipment' = ANY("sectors"));
