-- CreateTable
CREATE TABLE "rental_items" (
    "id" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "namePt" TEXT,
    "includes" TEXT,
    "includesPt" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "priceBRL" DECIMAL(12,2) NOT NULL,
    "perUnit" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_items_pkey" PRIMARY KEY ("id")
);

-- Itens iniciais da tabela de aluguel (valores informados pelo Daniel, em R$).
INSERT INTO "rental_items" ("id", "sortOrder", "name", "namePt", "includes", "includesPt", "quantity", "priceBRL", "perUnit", "updatedAt") VALUES
  (
    'rental-set',
    1,
    'SET RENTAL',
    'LOCAÇÃO DO SET',
    'Tower with monitor, light source, fiber optic cable, 10 mm laparoscopic optic, video camera, cabinet',
    'Torre com monitor, fonte de luz, cabo de fibra óptica, óptica de laparoscopia 10 mm, câmera de vídeo, armário',
    1,
    3000.00,
    false,
    CURRENT_TIMESTAMP
  ),
  (
    'rental-pincas',
    2,
    '20 SURGICAL FORCEPS',
    '20 PINÇAS CIRÚRGICAS',
    '5 needle holders, 5 graspers, 5 Medlary, 5 scissors',
    '5 porta-agulha, 5 grasper, 5 Medlary, 5 tesoura',
    20,
    1800.00,
    true,
    CURRENT_TIMESTAMP
  );
