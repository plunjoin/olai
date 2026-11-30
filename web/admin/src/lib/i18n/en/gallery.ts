// English translations, keyed by the Simplified Chinese source string.
// Scope: public gallery, gallery detail, personal library.
// Shared wording lives in web/shared/i18n and is overridden below.

import shared from '@shared/i18n/en/gallery';

const local: Record<string, string> = {
  '收藏': 'Favorite',
};

export default { ...shared, ...local };
