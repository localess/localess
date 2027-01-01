import { Injectable } from '@angular/core';
import { ValidationErrors } from '@angular/forms';
import { CONTENT_SLUG_PATTERN, TRANSLATION_KEY_PATTERN } from '@localess/shared';
import { dateLimitText } from '@shared/models/schema.model';
import { CommonPattern } from '@shared/validators/common.validator';

const entries = (count: number): string => (count === 1 ? '1 entry' : `${count} entries`);

@Injectable({
  providedIn: 'root',
})
export class FormErrorHandlerService {
  errors(errors: ValidationErrors | null | undefined): string | undefined | null {
    if (errors) {
      if (errors['required']) {
        return `Field is required.`;
      }
      if (errors['minlength']) {
        return `Minimum length is ${errors['minlength'].requiredLength}.`;
      }
      if (errors['maxlength']) {
        return `Maximum length is ${errors['maxlength'].requiredLength}.`;
      }
      if (errors['min']) {
        return `Minimum value is ${errors['min'].min}.`;
      }
      if (errors['max']) {
        return `Maximum value is ${errors['max'].max}.`;
      }
      if (errors['minEntries']) {
        return `Should have at least ${entries(errors['minEntries'].min)}.`;
      }
      if (errors['maxEntries']) {
        return `Should have at most ${entries(errors['maxEntries'].max)}.`;
      }
      if (errors['minDate']) {
        return `Should not be before ${dateLimitText(errors['minDate'].min)}.`;
      }
      if (errors['maxDate']) {
        return `Should not be after ${dateLimitText(errors['maxDate'].max)}.`;
      }
      if (errors['pattern']) {
        // ^$
        switch (errors['pattern'].requiredPattern) {
          case `^${CommonPattern.JSON_NAME}$`:
            return `Should contain with a-z, A-Z, 0-9, and underscore (_). Should start with a-z and end with a-z or A-Z or 0-9.`;
          case String(CONTENT_SLUG_PATTERN):
            return `Should contain only a-z, A-Z, 0-9, hyphen (-) and underscore (_). Should start and end with a letter or a digit.`;
          case `^${CommonPattern.ID}$`:
            return `Should contain only a-z, A-Z, 0-9, hyphen (-), dot (.) and underscore (_). Should start with a-z or A-Z and end with a-z or A-Z or 0-9.`;
          case `^${CommonPattern.ENUM_VALUE}$`:
            return `Should contain only a-z, A-Z, 0-9, hyphen (-) and underscore (_). Should start with a letter and end with a letter or a digit.`;
          // A schema name follows the same pattern (SCHEMA_NAME_PATTERN), with its own length limit.
          case String(TRANSLATION_KEY_PATTERN):
            return 'Should contain only a-z, A-Z, 0-9, dot (.), hyphen (-) and underscore (_). Should start with a letter and end with a letter or a digit.';
          case CommonPattern.SCHEMA_FIELD_NAME_TRANSLATION:
            return '_i18n_ is reserved for translations. Please avoid using it in the field name.';
          default:
            return `Doesn't match the pattern ${errors['pattern'].requiredPattern}`;
        }
      }
      if (errors['label']) {
        return `Remove the label '${errors['label'].label}': ${errors['label'].message}`;
      }
      if (errors['email']) {
        return `Field should be email.`;
      }
      if (errors['noSpace']) {
        return `No spaces allowed.`;
      }
      if (errors['noSpaceAtStart']) {
        return `No spaces at start.`;
      }
      if (errors['noSpaceAtEnd']) {
        return `No spaces at end.`;
      }
      if (errors['noSpaceAround']) {
        return `No spaces at start and end.`;
      }
      if (errors['httpUrl']) {
        return `Should be a full URL that starts with https:// or http://.`;
      }
      if (errors['webhookUrl']) {
        return `Should be an https:// URL (http:// only to localhost, where the server allows internal targets).`;
      }
      if (errors['previewUrl']) {
        return `Should be an absolute http:// or https:// URL of your site, on another origin than Localess.`;
      }
      if (errors['previewUrlPlaceholder']) {
        return `Unknown placeholder ${errors['previewUrlPlaceholder']}. Use {locale} and {slug}.`;
      }
      if (errors['requireObject']) {
        return `Choose value from the drop-down.`;
      }
      if (errors['duplicateEnumValue']) {
        return `The value '${errors['duplicateEnumValue'].value}' is used twice.`;
      }
      if (errors['unsafeUrl']) {
        return `A link can't be a ${errors['unsafeUrl'].scheme}: URL: it would run script on the site.`;
      }
      if (errors['wholeNumber']) {
        return `Should be a whole number.`;
      }
      if (errors['fieldRange']) {
        return `${errors['fieldRange'].message}.`;
      }
      if (errors['typeNameTaken']) {
        const { typeName, other, otherTypeName } = errors['typeNameTaken'];
        return typeName === otherTypeName
          ? `Takes the name ${typeName} in types and components, as the schema '${other}' does.`
          : `Takes the name ${typeName} in types and components, which differs only in case from ${otherTypeName} of the schema '${other}'.`;
      }
      if (errors['reservedPrefix']) {
        return `Names starting with ${errors['reservedPrefix'].prefix} are reserved.`;
      }
      if (errors['reservedName']) {
        return `The value is already reserved.`;
      }
      console.log(errors);
    }
    console.log('No matching error handler found for errors:', errors);

    return null;
  }
}
