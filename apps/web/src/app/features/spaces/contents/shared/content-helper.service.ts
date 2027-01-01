import { inject, Injectable } from '@angular/core';
import { FormArray, FormBuilder, FormGroup, FormRecord, ValidatorFn, Validators } from '@angular/forms';
import {
  CONTENT_DEFAULT_LOCALE,
  ContentAsset,
  ContentData,
  ContentReference,
  entryLimits,
  isFieldRequired,
  isFieldTranslatable,
  isListedBlock,
  isListField,
  Schema,
  SchemaComponent,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { ContentError } from '@shared/models/content.model';
import { CommonValidator } from '@shared/validators/common.validator';

import { extractSchemaContent } from './content.utils';
import { ContentValidator } from './content.validator';
import { liveCount, liveValue, StaleTargets } from './stale-content';

@Injectable({ providedIn: 'root' })
export class ContentHelperService {
  private readonly fb = inject(FormBuilder);

  /**
   * Validate Content Data against Schemas and locale
   * @param {ContentData} data - document
   * @param {Schema[]} schemas
   * @param {string} locale
   * @param targets - what says whether referenced documents and files still exist: a value that points to a deleted
   * one is no value for `required`, and neither is a block of a deleted or unlisted schema, or a removed option value.
   */
  validateContent(
    data: ContentData,
    schemas: Schema[],
    locale: string,
    targets: Pick<StaleTargets, 'documentExists' | 'assetExists'> = {},
  ): ContentError[] {
    //console.group('validateContent');
    const isDefaultLocale = CONTENT_DEFAULT_LOCALE.id === locale;
    const errors: ContentError[] = [];
    const schemasByName = new Map<string, Schema>(schemas.map(it => [it.name, it]));
    const staleTargets: StaleTargets = { ...targets, schemas: schemasByName };
    const contentIteration = [data];
    // Iterative traversing content and validating fields.
    let selectedContent = contentIteration.pop();
    while (selectedContent) {
      const schema = schemasByName.get(selectedContent._schema);
      if (schema && (schema.type === SchemaType.ROOT || schema.type === SchemaType.NODE)) {
        const schemaFieldsMap = new Map<string, SchemaField>(schema.fields?.map(it => [it.name, it]));
        const form = this.generateSchemaForm(schema, schemasByName, isDefaultLocale);
        const schemaContent = extractSchemaContent(selectedContent, schema, locale, true);
        for (const field of schema.fields ?? []) {
          if (!(field.name in schemaContent)) continue;
          const live = liveValue(field, schemaContent[field.name], staleTargets);
          if (live === undefined) delete schemaContent[field.name];
          else schemaContent[field.name] = live;
        }
        form.patchValue(schemaContent);

        // handle array like Asset/Reference Array
        Object.getOwnPropertyNames(schemaContent).forEach(fieldName => {
          const content = schemaContent[fieldName];
          //console.log(fieldName, content);
          if (content instanceof Array) {
            // Assets
            if (content.some(it => it.kind === SchemaFieldKind.ASSET)) {
              const assets: ContentAsset[] = content;
              const fa = form.controls[fieldName] as FormArray;
              assets.forEach(it => fa.push(this.assetContentToForm(it)));
            }
            // References
            if (content.some(it => it.kind === SchemaFieldKind.REFERENCE)) {
              const references: ContentReference[] = content;
              const fa = form.controls[fieldName] as FormArray;
              references.forEach(it => fa.push(this.referenceContentToForm(it)));
            }
          }
        });

        //console.log(schemaContent);
        //console.log(form.value);

        if (form.invalid) {
          for (const controlName in form.controls) {
            const component = schemaFieldsMap.get(controlName);
            const control = form.controls[controlName];
            if (control && control.invalid) {
              if (control instanceof FormGroup) {
                switch (control.value.kind) {
                  case SchemaFieldKind.LINK: {
                    errors.push({
                      contentId: selectedContent._id,
                      locale: locale,
                      schema: schema.displayName || schema.name,
                      fieldName: controlName,
                      fieldDisplayName: component?.displayName,
                      errors: control.controls['uri'].errors,
                    });
                    break;
                  }
                  case SchemaFieldKind.REFERENCE: {
                    errors.push({
                      contentId: selectedContent._id,
                      locale: locale,
                      schema: schema.displayName || schema.name,
                      fieldName: controlName,
                      fieldDisplayName: component?.displayName,
                      errors: control.controls['uri'].errors,
                    });
                    break;
                  }
                  case SchemaFieldKind.ASSET: {
                    errors.push({
                      contentId: selectedContent._id,
                      locale: locale,
                      schema: schema.displayName || schema.name,
                      fieldName: controlName,
                      fieldDisplayName: component?.displayName,
                      errors: control.controls['uri'].errors,
                    });
                    break;
                  }
                  default: {
                    console.log(`Unknown KIND : ${control.value}`);
                  }
                }
              } else {
                errors.push({
                  contentId: selectedContent._id,
                  locale: locale,
                  schema: schema.displayName || schema.name,
                  fieldName: controlName,
                  fieldDisplayName: component?.displayName,
                  errors: control.errors,
                });
              }
            } else {
              // Work around for Form Array required
              if (control instanceof FormArray) {
                if (isDefaultLocale && component && isFieldRequired(component, schemasByName)) {
                  if (control.length === 0) {
                    errors.push({
                      contentId: selectedContent._id,
                      locale: locale,
                      schema: schema.displayName || schema.name,
                      fieldName: controlName,
                      fieldDisplayName: component?.displayName,
                      errors: { required: true },
                    });
                  }
                }
              }
            }
          }
        }
        // SCHEMAS has no control in the form (its blocks are edited one by one), so `required` is checked here.
        if (isDefaultLocale) {
          for (const field of schema.fields ?? []) {
            if (field.kind !== SchemaFieldKind.SCHEMAS || !isFieldRequired(field, schemasByName)) continue;
            const blocks = liveValue(field, selectedContent[field.name], staleTargets);
            if (!Array.isArray(blocks) || blocks.length === 0) {
              errors.push({
                contentId: selectedContent._id,
                locale: locale,
                schema: schema.displayName || schema.name,
                fieldName: field.name,
                fieldDisplayName: field.displayName,
                errors: { required: true },
              });
            }
          }
        }
        // How many entries a list holds, without the stale ones. OPTIONS has it in the form: its control is the list itself.
        for (const field of schema.fields ?? []) {
          if (!isListField(field) || field.kind === SchemaFieldKind.OPTIONS) continue;
          const translated = isFieldTranslatable(field) && !isDefaultLocale;
          if (!isDefaultLocale && !translated) continue;
          const value = selectedContent[translated ? `${field.name}_i18n_${locale}` : field.name];
          const broken = ContentValidator.entryErrors(liveCount(field, value, staleTargets), entryLimits(field, schemasByName));
          if (broken) {
            errors.push({
              contentId: selectedContent._id,
              locale: locale,
              schema: schema.displayName || schema.name,
              fieldName: field.name,
              fieldDisplayName: field.displayName,
              errors: broken,
            });
          }
        }
        // Only the blocks a field still lists are validated: one of a deleted or unlisted schema can't be edited.
        for (const field of schema.fields ?? []) {
          if (field.kind !== SchemaFieldKind.SCHEMA && field.kind !== SchemaFieldKind.SCHEMAS) continue;
          const value = selectedContent[field.name];
          const blocks: unknown[] = Array.isArray(value) ? value : [value];
          for (const it of blocks) if (isListedBlock(field, it, schemasByName)) contentIteration.push(it);
        }
      }
      selectedContent = contentIteration.pop();
    }
    //console.log('errors', errors);
    //console.groupEnd();
    return errors;
  }

  /** The form of a document or block of `schema`; `schemas`: all of the space, by name. */
  generateSchemaForm(schema: SchemaComponent, schemas: ReadonlyMap<string, Schema>, isDefaultLocale: boolean): FormRecord {
    //console.group('ContentHelperService:generateSchemaForm')
    //console.log('schema', schema)
    const form: FormRecord = this.fb.record({});
    for (const field of schema.fields || []) {
      const validators: ValidatorFn[] = [];
      // Mark required only in default locale
      if (isDefaultLocale && isFieldRequired(field, schemas)) {
        validators.push(Validators.required);
      }
      // translatable + isDefaultLocale => disabled = false
      // translatable + !isDefaultLocale => disabled = false
      // !translatable + isDefaultLocale => disabled = false
      // !translatable + !isDefaultLocale => disabled = true
      const disabled = !(isFieldTranslatable(field) || isDefaultLocale);
      switch (field.kind) {
        case SchemaFieldKind.RICH_TEXT: {
          // The value is a TipTap document: emptiness and length are its text's (ContentValidator).
          const richText = validators.filter(it => it !== Validators.required);
          if (isDefaultLocale && isFieldRequired(field, schemas)) richText.push(ContentValidator.richTextRequired);
          richText.push(ContentValidator.richTextLength(field.minLength, field.maxLength));
          form.setControl(field.name, this.fb.control<unknown>({ value: undefined, disabled: disabled }, richText));
          break;
        }
        case SchemaFieldKind.TEXT:
        case SchemaFieldKind.TEXTAREA:
        case SchemaFieldKind.MARKDOWN: {
          if (field.minLength) {
            validators.push(Validators.minLength(field.minLength));
          }
          if (field.maxLength) {
            validators.push(Validators.maxLength(field.maxLength));
          }
          form.setControl(
            field.name,
            this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.NUMBER: {
          // `!= null`, not truthiness: 0 is a real limit (a price can't be negative).
          if (field.minValue != null) {
            validators.push(Validators.min(field.minValue));
          }
          if (field.maxValue != null) {
            validators.push(Validators.max(field.maxValue));
          }
          form.setControl(
            field.name,
            this.fb.control<number | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.COLOR: {
          form.setControl(
            field.name,
            this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.BOOLEAN: {
          // In the default locale a switch nobody touched shows off, so it is `false`, also after reset().
          // In another locale `undefined` means the field still uses the default locale's value.
          form.setControl(
            field.name,
            isDefaultLocale
              ? this.fb.control<boolean>(false, { nonNullable: true, validators })
              : this.fb.control<boolean | undefined>({ value: undefined, disabled: disabled }, validators),
          );
          break;
        }
        case SchemaFieldKind.DATE: {
          validators.push(ContentValidator.dateLimits(field));
          form.setControl(
            field.name,
            this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.DATETIME: {
          validators.push(ContentValidator.dateLimits(field));
          form.setControl(
            field.name,
            this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.OPTION: {
          form.setControl(
            field.name,
            this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.OPTIONS: {
          validators.push(ContentValidator.entries(entryLimits(field, schemas), value => liveCount(field, value, { schemas })));
          form.setControl(
            field.name,
            this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
        case SchemaFieldKind.LINK: {
          const link = this.fb.group({
            kind: this.fb.control(SchemaFieldKind.LINK, Validators.required),
            type: this.fb.control<'url' | 'content'>('url', Validators.required),
            target: this.fb.control<'_blank' | '_self'>('_self', Validators.required),
            uri: this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: false, //disabled
              },
              [...validators, ContentValidator.safeUrl],
            ),
          });
          form.setControl(field.name, link);
          break;
        }
        case SchemaFieldKind.REFERENCE: {
          const link = this.fb.group({
            kind: this.fb.control(SchemaFieldKind.REFERENCE, Validators.required),
            uri: this.fb.control<string | undefined>(
              {
                value: undefined,
                disabled: false, //disabled
              },
              validators,
            ),
          });
          form.setControl(field.name, link);
          break;
        }
        case SchemaFieldKind.REFERENCES: {
          if (isDefaultLocale && isFieldRequired(field, schemas)) {
            validators.push(CommonValidator.minLength(1));
          }
          form.setControl(field.name, this.fb.array([], validators));
          break;
        }
        case SchemaFieldKind.ASSET: {
          form.setControl(
            field.name,
            this.fb.group({
              uri: this.fb.control<string | undefined>(
                {
                  value: undefined,
                  disabled: false, //disabled
                },
                validators,
              ),
              kind: this.fb.control(SchemaFieldKind.ASSET, Validators.required),
            }),
          );
          break;
        }
        case SchemaFieldKind.ASSETS: {
          if (isDefaultLocale && isFieldRequired(field, schemas)) {
            validators.push(CommonValidator.minLength(1));
          }
          form.setControl(field.name, this.fb.array([], validators));
          break;
        }
        case SchemaFieldKind.SCHEMA: {
          form.setControl(
            field.name,
            this.fb.control<any | undefined>(
              {
                value: undefined,
                disabled: disabled,
              },
              validators,
            ),
          );
          break;
        }
      }
    }
    //console.groupEnd()
    return form;
  }

  assetContentToForm(asset: ContentAsset): FormGroup {
    return this.fb.group({
      uri: this.fb.control(asset.uri),
      kind: this.fb.control(asset.kind),
    });
  }

  referenceContentToForm(reference: ContentReference): FormGroup {
    return this.fb.group({
      uri: this.fb.control(reference.uri),
      kind: this.fb.control(reference.kind),
    });
  }
}
