import { Logger } from '@nestjs/common';
import {
  EMPTY_EXTRACTION,
  extractJson,
  parseExtraction,
  type ReceiptReader,
} from './receipt-reader';

const PROMPT = `Sos un lector de comprobantes de transferencias y pagos de Argentina (bancos, Mercado Pago, Ualá, Naranja X, Brubank, Lemon, etc.).
Leé la imagen y respondé SOLO un objeto JSON, sin texto adicional, con estas claves:
- "isReceipt": true si es un comprobante de transferencia o pago; false si no.
- "amount": importe transferido como número en pesos, con decimales (ej. 50000.01). Sin signo $ ni separadores de miles.
- "paidAt": fecha y hora del comprobante, tal como figura, en formato "YYYY-MM-DDTHH:mm".
- "payerName": nombre de quien envía el dinero (origen).
- "payerTaxId": CUIT, CUIL o DNI de quien envía, solo dígitos.
- "bankName": banco o billetera que emitió el comprobante.
- "operationCode": el código de la operación, copiado carácter por carácter. Si hay varios, preferí el "Código de identificación" o "ID COELSA"; si no, el "Número de operación" o "ID de transacción".
- "destinationName": nombre de quien recibe.
- "destinationAlias": alias, CVU o CBU de destino si figura.
- "confidence": de 0 a 1, qué tan seguro estás de la lectura del importe y del código.
Usá null para lo que no figure. No inventes datos.`;

/**
 * Lee comprobantes con un modelo de Anthropic con visión
 * (RECEIPTS_AI_PROVIDER=anthropic, ANTHROPIC_API_KEY, RECEIPTS_AI_MODEL).
 * El comprobante se manda solo para leerlo; no se guarda en el proveedor.
 */
export class ClaudeReceiptReader implements ReceiptReader {
  readonly name = 'anthropic';
  private readonly logger = new Logger(ClaudeReceiptReader.name);

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async read(file: Buffer, mimeType: string) {
    const media =
      mimeType === 'application/pdf'
        ? {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: file.toString('base64'),
            },
          }
        : {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mimeType,
              data: file.toString('base64'),
            },
          };
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 600,
        system: PROMPT,
        messages: [
          {
            role: 'user',
            content: [media, { type: 'text', text: 'Leé este comprobante.' }],
          },
        ],
      }),
    });
    if (!res.ok) {
      // No se loguea el cuerpo: puede repetir datos del comprobante.
      this.logger.warn(`Lectura de comprobante → ${res.status}`);
      throw new Error(`El lector de comprobantes respondió ${res.status}`);
    }
    const body = (await res.json()) as {
      content?: { type: string; text?: string }[];
    };
    const text = body.content?.find((c) => c.type === 'text')?.text ?? '';
    const json = extractJson(text);
    return json ? parseExtraction(json) : { ...EMPTY_EXTRACTION };
  }
}
