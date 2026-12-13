-- Comprobantes: las imágenes de comprobantes se guardan como privadas.

-- AlterTable
ALTER TABLE "MediaAsset" ADD COLUMN     "private" BOOLEAN NOT NULL DEFAULT false;
