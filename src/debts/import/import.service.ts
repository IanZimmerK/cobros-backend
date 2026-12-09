import { BadRequestException, Injectable } from '@nestjs/common';
import { Customer } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DebtsService } from '../debts.service';
import { ConfirmImportDto, ImportRowDto, PreviewImportDto } from './import.dto';
import { parseRows } from './parse-rows';
import { MAX_IMPORT_ROWS, readSheets } from './read-sheet';
import { normalizeText } from './values';

export interface ImportOutcome {
  line: number;
  result: 'created' | 'duplicate' | 'error';
  debtId?: string;
  message?: string;
}

/**
 * Importación de clientes y deudas desde Excel o CSV (RF-06), en dos pasos:
 * 1. preview: lee la planilla, reconoce las columnas y devuelve cada fila con
 *    sus avisos. No guarda nada.
 * 2. confirm: recibe las filas que el usuario aceptó y crea clientes y deudas.
 *    Volver a importar la misma planilla no duplica deudas con comprobante.
 */
@Injectable()
export class DebtImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly debts: DebtsService,
  ) {}

  async preview(dto: PreviewImportDto) {
    const data = Buffer.from(dto.contentBase64, 'base64');
    if (!data.length) throw new BadRequestException('El archivo está vacío');
    const sheets = await readSheets(dto.fileName, data);
    const candidates = dto.sheet
      ? sheets.filter((s) => s.name === dto.sheet)
      : sheets;
    if (!candidates.length) throw new BadRequestException('No existe esa hoja');

    // Sin hoja elegida: la que más filas importables reconoce.
    let best: {
      sheet: string;
      result: NonNullable<ReturnType<typeof parseRows>>;
    } | null = null;
    for (const sheet of candidates) {
      const result = parseRows(sheet.rows, {
        defaultAreaCode: dto.defaultAreaCode,
      });
      if (!result) continue;
      const score = result.summary.ok + result.summary.warnings;
      if (
        !best ||
        score > best.result.summary.ok + best.result.summary.warnings
      )
        best = { sheet: sheet.name, result };
    }
    if (!best)
      throw new BadRequestException(
        'No encontramos las columnas. La planilla tiene que tener al menos una columna de cliente y una de importe.',
      );
    if (best.result.rows.length > MAX_IMPORT_ROWS)
      throw new BadRequestException(
        `La planilla tiene más de ${MAX_IMPORT_ROWS} filas: dividila en partes`,
      );
    return {
      sheets: sheets.map((s) => s.name),
      sheet: best.sheet,
      ...best.result,
    };
  }

  async confirm(businessId: string, userId: string, dto: ConfirmImportDto) {
    const customers = await this.prisma.customer.findMany({
      where: { businessId },
    });
    const byTaxId = new Map<string, Customer>();
    const byName = new Map<string, Customer>();
    const index = (c: Customer) => {
      if (c.taxId) byTaxId.set(c.taxId, c);
      byName.set(normalizeText(`${c.firstName} ${c.lastName}`), c);
      byName.set(normalizeText(c.firstName), c);
    };
    customers.forEach(index);

    let customersCreated = 0;
    const outcomes: ImportOutcome[] = [];
    for (const row of dto.rows) {
      try {
        let customer =
          (row.taxId && byTaxId.get(row.taxId)) ||
          byName.get(normalizeText(row.customerName));
        if (!customer) {
          customer = await this.prisma.customer.create({
            data: {
              businessId,
              firstName: row.customerName,
              lastName: row.contactName ?? '',
              taxId: row.taxId,
              phone: row.phone,
            },
          });
          customersCreated++;
          index(customer);
        } else if (
          (!customer.taxId && row.taxId) ||
          (!customer.phone && row.phone)
        ) {
          // Completa datos que el cliente no tenía cargados; no pisa los existentes.
          customer = await this.prisma.customer.update({
            where: { id: customer.id },
            data: {
              ...(!customer.taxId && row.taxId && { taxId: row.taxId }),
              ...(!customer.phone && row.phone && { phone: row.phone }),
            },
          });
          index(customer);
        }

        if (await this.alreadyImported(businessId, customer.id, row)) {
          outcomes.push({
            line: row.line,
            result: 'duplicate',
            message: 'Ya estaba cargada',
          });
          continue;
        }
        const debt = await this.debts.create(
          businessId,
          userId,
          {
            customerId: customer.id,
            concept: row.concept,
            amountCents: row.amountCents,
            issuedAt: row.issuedAt,
            dueDate: row.dueDate,
            externalRef: row.externalRef,
            notes: row.notes,
          },
          { source: 'IMPORT', defaultTermDays: dto.defaultTermDays },
        );
        outcomes.push({ line: row.line, result: 'created', debtId: debt.id });
      } catch (e) {
        outcomes.push({
          line: row.line,
          result: 'error',
          message: e instanceof Error ? e.message : 'Error desconocido',
        });
      }
    }

    await this.prisma.auditLog.create({
      data: {
        businessId,
        userId,
        action: 'debt.import',
        entity: 'debt',
        metadata: {
          rows: dto.rows.length,
          created: outcomes.filter((o) => o.result === 'created').length,
          customersCreated,
        },
      },
    });
    return {
      debtsCreated: outcomes.filter((o) => o.result === 'created').length,
      duplicates: outcomes.filter((o) => o.result === 'duplicate').length,
      errors: outcomes.filter((o) => o.result === 'error').length,
      customersCreated,
      outcomes,
    };
  }

  /** Misma deuda ya cargada: mismo cliente, comprobante (o concepto y fecha) e importe, no anulada. */
  private async alreadyImported(
    businessId: string,
    customerId: string,
    row: ImportRowDto,
  ) {
    const count = await this.prisma.debt.count({
      where: {
        businessId,
        customerId,
        amountCents: row.amountCents,
        status: { not: 'CANCELED' },
        ...(row.externalRef
          ? { externalRef: row.externalRef }
          : {
              concept: row.concept,
              ...(row.issuedAt && {
                issuedAt: new Date(`${row.issuedAt}T00:00:00.000Z`),
              }),
            }),
      },
    });
    return count > 0;
  }
}
