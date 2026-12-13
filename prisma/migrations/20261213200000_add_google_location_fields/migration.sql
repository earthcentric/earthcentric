ALTER TABLE "Address"
ADD COLUMN "recipientName" TEXT,
ADD COLUMN "phone" TEXT,
ADD COLUMN "houseNumber" TEXT,
ADD COLUMN "area" TEXT,
ADD COLUMN "district" TEXT,
ADD COLUMN "googlePlaceId" TEXT,
ADD COLUMN "locationSource" TEXT,
ADD COLUMN "mapsUrl" TEXT,
ADD COLUMN "deliveryInstructions" TEXT;

ALTER TABLE "WarehouseLocation"
ADD COLUMN "warehouseName" TEXT,
ADD COLUMN "googlePlaceId" TEXT,
ADD COLUMN "locationSource" TEXT;
