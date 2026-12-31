import { ValidatorFn, Validators } from '@angular/forms';
import { CommonValidator } from '@shared/validators/common.validator';

export class TokenValidator {
  public static NAME: ValidatorFn[] = CommonValidator.SHORT_NAME;
  public static CACHE_TTL: ValidatorFn[] = [Validators.min(0), Validators.max(31536000)];
}
