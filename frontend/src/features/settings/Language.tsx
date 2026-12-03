import {
  LANG_NAMES,
  languageChoice,
  setLanguage,
  t,
  type LangChoice,
} from '../../shared/i18n'
import { Picker } from './Picker'

// Settings and the sign-in page: Automatic / English / Deutsch, this device
// only; a pick reloads the page in it.
export function LanguagePicker() {
  return (
    <Picker
      label={t('settings.language')}
      current={languageChoice()}
      choices={[
        { id: 'auto', text: t('settings.languageAuto') },
        { id: 'en', text: LANG_NAMES.en },
        { id: 'de', text: LANG_NAMES.de },
      ]}
      pick={(id) => setLanguage(id as LangChoice)}
    />
  )
}
