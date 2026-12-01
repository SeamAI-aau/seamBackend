import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

/**
 * Class-level style check: passes when at least one of `fields` is present
 * (not undefined) on the validated object.
 *
 * Attach it to a dedicated, otherwise-unused carrier property (declare e.g.
 * `readonly _atLeastOne?: undefined;`) and NOT to an @IsOptional() field:
 * @IsOptional() skips every validator on its property when the value is
 * undefined, which would silently disable this check. The carrier itself must
 * stay undefined, so clients cannot smuggle a value through it.
 */
export function hasAtLeastOneField(obj: unknown, fields: readonly string[]): boolean {
  if (!obj || typeof obj !== 'object') return false;
  const record = obj as Record<string, unknown>;
  return fields.some((f) => record[f] !== undefined);
}

export function AtLeastOneField(
  fields: readonly string[],
  validationOptions?: ValidationOptions,
) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'atLeastOneField',
      target: object.constructor,
      propertyName,
      options: {
        message: `At least one of the following fields is required: ${fields.join(', ')}`,
        ...validationOptions,
      },
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          return value === undefined && hasAtLeastOneField(args.object, fields);
        },
      },
    });
  };
}
