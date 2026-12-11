import {
  EMPTY_EXTRACTION,
  extractJson,
  parseExtraction,
  type ReceiptReader,
} from './receipt-reader';

/**
 * Lector simulado para desarrollo y pruebas (RECEIPTS_AI_PROVIDER=fake): si el
 * archivo es un JSON con los datos del comprobante, los devuelve tal cual; si
 * es una imagen, la marca como no leída.
 */
export class FakeReceiptReader implements ReceiptReader {
  readonly name = 'fake';
  read(file: Buffer) {
    const json = extractJson(file.toString('utf8'));
    return Promise.resolve(
      json
        ? parseExtraction(json)
        : { ...EMPTY_EXTRACTION, isReceipt: true, confidence: 0 },
    );
  }
}
