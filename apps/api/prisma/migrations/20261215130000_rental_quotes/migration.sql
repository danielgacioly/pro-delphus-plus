-- CreateEnum
CREATE TYPE "RentalPeriodUnit" AS ENUM ('MONTH', 'QUARTER', 'SEMESTER', 'YEAR');

-- CreateTable
CREATE TABLE "rental_quotes" (
    "id" TEXT NOT NULL,
    "quoteNumber" TEXT NOT NULL,
    "language" "QuoteLanguage" NOT NULL DEFAULT 'PT',
    "clientPrefix" "ClientPrefix" NOT NULL DEFAULT 'NONE',
    "clientName" TEXT NOT NULL,
    "clientId" TEXT,
    "notes" TEXT,
    "periodUnit" "RentalPeriodUnit" NOT NULL DEFAULT 'MONTH',
    "periods" INTEGER NOT NULL DEFAULT 1,
    "total" DECIMAL(12,2) NOT NULL,
    "pdfUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "rental_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_quote_items" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "rentalItemId" TEXT,
    "title" TEXT NOT NULL,
    "includes" TEXT,
    "quantity" INTEGER NOT NULL,
    "listPrice" DECIMAL(12,2) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "lineTotal" DECIMAL(12,2) NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "rental_quote_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rental_quotes_quoteNumber_key" ON "rental_quotes"("quoteNumber");

-- AddForeignKey
ALTER TABLE "rental_quotes" ADD CONSTRAINT "rental_quotes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quotes" ADD CONSTRAINT "rental_quotes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quote_items" ADD CONSTRAINT "rental_quote_items_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "rental_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quote_items" ADD CONSTRAINT "rental_quote_items_rentalItemId_fkey" FOREIGN KEY ("rentalItemId") REFERENCES "rental_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
