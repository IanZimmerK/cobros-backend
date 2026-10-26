import { registerDecorator, ValidationOptions } from 'class-validator';

export function MaxByteLength(max: number, options?: ValidationOptions) {
  return (target: object, propertyName: string) => {
    registerDecorator({
      name: 'maxByteLength',
      target: target.constructor,
      propertyName,
      constraints: [max],
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= max,
        defaultMessage: () =>
          `${propertyName} debe tener como máximo ${max} bytes UTF-8`,
      },
    });
  };
}
