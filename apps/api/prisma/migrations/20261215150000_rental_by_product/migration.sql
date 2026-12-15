-- Aluguel passa a ser por PRODUTO: qualquer simulador pode ser alugado e o
-- valor mensal é digitado no orçamento (não existe valor padrão). Os dois itens
-- que existiam na tabela de aluguel viram produtos do setor Equipamentos.

-- Setor Equipamentos
INSERT INTO "sectors" ("id", "name", "namePt")
VALUES ('sector-equipment', 'Equipment', 'Equipamentos')
ON CONFLICT ("name") DO NOTHING;

-- Produtos de equipamento (sem preço de venda: o preço é cadastrado em Produtos).
INSERT INTO "products" ("id", "sku", "name", "description", "descriptionPt", "components", "componentsPt", "sectors", "kind", "updatedAt")
VALUES
  (
    'equip-torre',
    'EQP-TORRE',
    'Videolaparoscopy Tower',
    'Complete videolaparoscopy tower.',
    'Torre de videolaparoscopia completa.',
    'Tower with monitor, light source, fiber optic cable, 10 mm laparoscopic optic, video camera, cabinet',
    'Torre com monitor, fonte de luz, cabo de fibra óptica, óptica de laparoscopia 10 mm, câmera de vídeo, armário',
    ARRAY['Equipment'],
    'COMPLETE_MODEL',
    CURRENT_TIMESTAMP
  ),
  (
    'equip-pincas',
    'EQP-PINCAS',
    'Surgical Forceps Kit (20 pcs)',
    'Kit of 20 surgical forceps.',
    'Kit de 20 pinças cirúrgicas.',
    '5 needle holders, 5 graspers, 5 Medlary, 5 scissors',
    '5 porta-agulha, 5 grasper, 5 Medlary, 5 tesoura',
    ARRAY['Equipment'],
    'COMPLETE_MODEL',
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("id") DO NOTHING;

-- Itens de orçamento de aluguel: de rentalItemId para productId.
ALTER TABLE "rental_quote_items" ADD COLUMN "productId" TEXT, ADD COLUMN "sku" TEXT,
  ADD COLUMN "description" TEXT, ADD COLUMN "components" TEXT, ADD COLUMN "salePrice" DECIMAL(12,2);

UPDATE "rental_quote_items" SET
  "productId" = CASE "rentalItemId" WHEN 'rental-set' THEN 'equip-torre' WHEN 'rental-pincas' THEN 'equip-pincas' END,
  "sku" = CASE "rentalItemId" WHEN 'rental-set' THEN 'EQP-TORRE' WHEN 'rental-pincas' THEN 'EQP-PINCAS' END,
  "components" = "includes";

-- Um item que não casou com nenhum dos dois não tem como virar produto.
DELETE FROM "rental_quote_items" WHERE "productId" IS NULL;

ALTER TABLE "rental_quote_items"
  ALTER COLUMN "productId" SET NOT NULL,
  ALTER COLUMN "sku" SET NOT NULL,
  DROP COLUMN "rentalItemId",
  DROP COLUMN "includes",
  DROP COLUMN "listPrice";

ALTER TABLE "rental_quote_items"
  ADD CONSTRAINT "rental_quote_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A tabela de aluguel com valores fixos deixa de existir.
DROP TABLE "rental_items";
